export const reactionChoices = [
  ['👍', 'Thumbs up'], ['❤️', 'Heart'], ['🎉', 'Celebrate'], ['😂', 'Laugh'],
  ['🙌', 'Raised hands'], ['🙏', 'Thank you'], ['👌', 'Okay'], ['🤣', 'Rolling laugh'],
  ['👏', 'Applause'], ['🔥', 'Fire'], ['💯', 'Hundred'], ['✅', 'Done'],
  ['👀', 'Eyes'], ['🤔', 'Thinking'], ['✨', 'Sparkles'], ['🚀', 'Rocket'],
  ['💪', 'Strong'], ['🤝', 'Handshake'], ['🥳', 'Party'], ['😍', 'Love it'],
  ['😊', 'Smile'], ['😮', 'Surprised'], ['😢', 'Sad'], ['😅', 'Relieved'],
  ['💡', 'Idea'], ['💜', 'Purple heart'], ['☕', 'Coffee'], ['⭐', 'Star'],
  ['👋', 'Wave'], ['🫶', 'Heart hands'], ['🏆', 'Trophy'], ['🎯', 'On target'],
];

export const textStyles = ['bold', 'italic', 'underline', 'strike', 'large', 'accent', 'link'];

export function validChatLink(value) {
  try {
    const url = new URL(value);
    return typeof value === 'string' && value.length <= 2048 &&
      ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}

export function validFormat(mark, length) {
  return mark && Number.isInteger(mark.start) && Number.isInteger(mark.end) &&
    mark.start >= 0 && mark.start < mark.end && mark.end <= length &&
    textStyles.includes(mark.kind) && (mark.kind !== 'link' || validChatLink(mark.href));
}

// Keep the newest 100 positions. The desktop displays 99+ beyond two digits.
export function conversationProgress(old, { received = '', readThrough = '' }) {
  const latest = received > (old.latest || '') ? received : old.latest || '';
  const read = readThrough > (old.readThrough || '') ? readThrough : old.readThrough || '';
  const positions = old.unreadPositions || (old.unread && old.latest ? [old.latest] : []);
  const unreadPositions = [...new Set([...positions, received])].filter(p => p > read).sort().slice(-100);
  return { ...old, latest, readThrough: read, unread: latest > read, unreadPositions };
}
