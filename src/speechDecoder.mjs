// Start with Whisper's start token alone. The packaged library would otherwise
// insert an English prompt before inspecting the audio, including in Auto mode.
export function speechDecoder(config, language) {
  const en = config.lang_to_id['<|en|>'],
    es = config.lang_to_id['<|es|>'];
  const scores = [];
  const process = ([ids], logits) => {
    const data = logits.data;
    if (ids.length < 4) {
      const lang =
        language === 'english' ? en : language === 'spanish' ? es : data[es] > data[en] ? es : en;
      const next = [null, lang, config.task_to_id.transcribe, config.no_timestamps_token_id][
        ids.length
      ];
      data.fill(-Infinity);
      data[next] = 0;
    } else {
      if (ids.length === 4)
        for (const token of config.begin_suppress_tokens) data[token] = -Infinity;
      // Greedy decoding selects the maximum. Keep its log probability,
      // excluding the forced language/task prefix and the end marker.
      let best = 0;
      for (let i = 1; i < data.length; i++) if (data[i] > data[best]) best = i;
      if (best !== config.eos_token_id) {
        let total = 0;
        for (const value of data) total += Math.exp(value - data[best]);
        scores.push(-Math.log(total));
      }
    }
    return logits;
  };
  return {
    scores,
    options: {
      decoder_input_ids: [config.decoder_start_token_id],
      begin_suppress_tokens: [],
      logits_processor: [process],
      do_sample: false,
      max_new_tokens: 150,
    },
  };
}

export function captionText(raw, scores, seconds) {
  const text = raw.trim().replace(/\s+/g, ' ');
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  const average = scores.reduce((sum, item) => sum + item, 0) / scores.length;
  const unclear = '(inaudible)';
  if (
    !words.length ||
    !(average >= -0.95) ||
    scores.length >= 147 ||
    words.length > 7 * seconds + 3 ||
    /[^\p{Script=Latin}\p{M}\p{N}\p{P}\p{S}\s]/u.test(text) ||
    /^(?:\[.*\]|\(.*\)|♪.*|thanks? for watching|gracias por ver el v[ií]deo|subt[ií]tulos (?:por|realizados).*)[.! ]*$/i.test(
      text,
    )
  )
    return unclear;
  const phrase = words.join(' ');
  return /(?:^| )((?:\S+ ){1,8})\1{3}/u.test(phrase + ' ') ? unclear : text;
}
