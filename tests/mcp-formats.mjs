import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { extract, attachmentContent } from '../functions/mcp/attachments.mjs';
import {
  eventsFor,
  signature,
  publicAddress,
  endpoint,
} from '../functions/mcp/webhooks.mjs';
import { createHmac } from 'node:crypto';
const info = (c) => JSON.parse(c[0].text);
function fixture(entries) {
  return Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries(entries).map(([k, v]) => [k, strToU8(v)]),
      ),
    ),
  );
}
function pdf() {
  const stream = 'BT /F1 20 Tf 12 40 Td (Hello PDF) Tj ET',
    objs = [
      '<< /Type /Catalog /Pages 2 0 R >>',
      '<< /Type /Pages /Kids [3 0 R 3 0 R] /Count 2 >>',
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 180 100] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
      '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
      '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
    ];
  let s = '%PDF-1.4\n';
  const offsets = [0];
  objs.forEach((o, i) => {
    offsets.push(s.length);
    s += i + 1 + ' 0 obj\n' + o + '\nendobj\n';
  });
  const x = s.length;
  s +=
    'xref\n0 6\n0000000000 65535 f \n' +
    offsets
      .slice(1)
      .map((n) => String(n).padStart(10, '0') + ' 00000 n \n')
      .join('') +
    'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n' +
    x +
    '\n%%EOF';
  return Buffer.from(s);
}
for (const [kind, entries, expected] of [
  [
    'docx',
    {
      'word/document.xml':
        '<w:document><w:p><w:r><w:t>Hello &amp; bye</w:t></w:r></w:p></w:document>',
    },
    'Hello & bye',
  ],
  [
    'xlsx',
    {
      'xl/sharedStrings.xml': '<sst><si><t>Sheet value</t></si></sst>',
      'xl/worksheets/sheet1.xml':
        '<worksheet><row><c r="A1" t="s"><v>0</v></c></row></worksheet>',
    },
    'A1=Sheet value',
  ],
  [
    'pptx',
    {
      'ppt/slides/slide1.xml':
        '<p:sld><a:p><a:r><a:t>Slide value</a:t></a:r></a:p></p:sld>',
    },
    'Slide value',
  ],
])
  test('get_attachment reads ' + kind, async () => {
    assert.ok(
      info(
        await extract(
          fixture(entries),
          { id: 'a', name: 'file.' + kind, mime: 'application/octet-stream' },
          {},
        ),
      ).text.includes(expected),
    );
  });
for (const ext of ['csv', 'md'])
  test('get_attachment pages ' + ext, async () => {
    const bytes = Buffer.from('A'.repeat(49000)),
      file = { id: 'a', name: 'file.' + ext, mime: 'text/plain' };
    const a = info(await extract(bytes, file, {})),
      b = info(await extract(bytes, file, { cursor: a.next }));
    assert.equal(a.text + b.text, bytes.toString());
    assert.equal(b.next, null);
  });
test('get_attachment returns image blocks and paged PDF text and rendered PNG', async () => {
  const file = { id: 'a', name: 'a.pdf', mime: 'application/pdf' },
    bytes = pdf();
  const a = info(await extract(bytes, file, {}));
  assert.match(a.text, /Hello PDF/);
  assert.equal(info(await extract(bytes, file, { cursor: a.next })).page, 2);
  const image = (await extract(bytes, file, { render: 'image', page: 1 })).at(
    -1,
  );
  assert.equal(image.mimeType, 'image/png');
  assert.equal(
    Buffer.from(image.data, 'base64').subarray(1, 4).toString(),
    'PNG',
  );
  assert.deepEqual(
    await extract(
      Buffer.from(image.data, 'base64'),
      { name: 'copy.png', mime: 'image/png', id: 'b' },
      {},
    ),
    [image],
  );
});
test('webhook signature covers timestamp and exact bytes; callbacks are public HTTPS', () => {
  assert.equal(
    signature('abc', '123', '{}'),
    't=123,v1=' + createHmac('sha256', 'abc').update('123.{}').digest('hex'),
  );
  for (const ip of [
    '127.0.0.1',
    '169.254.169.254',
    '::1',
    '::ffff:10.1.2.3',
    'fd00::1',
  ])
    assert.equal(publicAddress(ip), false);
  assert.equal(publicAddress('8.8.8.8'), true);
  assert.throws(() => endpoint('http://example.org'));
});
test('webhook event families include only resource references', () => {
  const msg = eventsFor(
    'outbox',
    null,
    {
      type: 'channel_message',
      channel: 'c',
      message: 'm',
      by: 'u',
      mentions: ['v'],
    },
    {},
  );
  assert.deepEqual(
    msg.map((x) => x.type),
    ['message.created', 'mention.created'],
  );
  for (const [old, next, type] of [
    [null, {}, 'created'],
    [{}, { title: 'b' }, 'updated'],
    [{}, { cancelled: true }, 'cancelled'],
    [{}, { ended: true }, 'ended'],
  ])
    assert.equal(
      eventsFor('meeting', old, next, { room: 'm' })[0].type,
      'meeting.' + type,
    );
  assert.equal(
    eventsFor('ticket', { rev: 0 }, { rev: 1 }, { board: 'b', ticket: 't' })[0]
      .type,
    'ticket.updated',
  );
  assert.equal(
    eventsFor('eod', null, { rev: 1 }, { day: '2026-01-01', member: 'm' })[0]
      .type,
    'eod.submitted',
  );
});

test('attachments above 20 MiB get a five-minute signed URL without reading their bytes', async () => {
  const now = Date.now(),
    object = { name: 'private/test' },
    file = { name: 'large.bin', size: 20 * 1048576 + 1 };
  const result = info(
    await attachmentContent(file, {}, object, async (target, expires) => {
      assert.equal(target, object);
      assert.ok(Math.abs(expires - now - 300000) < 1000);
      return 'https://example.org/signed-test';
    }),
  );
  assert.equal(result.size, file.size);
  assert.match(result.url, /signed-test/);
});

test('outgoing webhooks POST the signed bytes without following redirects', async t => {
  const { default: https } = await import('node:https');
  const { EventEmitter } = await import('node:events');
  const { deliver } = await import('../functions/mcp/webhooks.mjs');
  const event={id:'delivery-one',type:'message.created',channel:'test',message:'one'};
  let statusCode=204;
  t.mock.method(https,'request',(url,options,callback)=>{
    assert.equal(options.method,'POST');
    const stream=new EventEmitter();
    stream.end=body=>{
      assert.deepEqual(JSON.parse(body),event);
      const headers=options.headers;
      assert.equal(headers['Content-Type'],'application/json');
      assert.equal(headers['X-Monexus-Delivery'],event.id);
      assert.equal(headers['X-Monexus-Signature'],signature('test-secret',headers['X-Monexus-Timestamp'],body, hook.signatureFormat || 'sha256'));
      callback({statusCode,destroy(){}});
      stream.emit('close');
    };
    return stream;
  });
  const hook={url:'https://8.8.8.8/fixture',secret:'test-secret'};
  await deliver(hook,event);
  hook.signatureFormat='timestamp-v1';await deliver(hook,event);
  statusCode=302;await assert.rejects(deliver(hook,event),/302/);
});
