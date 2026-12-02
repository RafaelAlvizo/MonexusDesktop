// Devices and playback levels belong to this account on this computer.
export function meetingPreference(uid, key, fallback) {
  try {
    const value = JSON.parse(localStorage.getItem('monexus.meetingPrefs.' + uid + '.' + key));
    return typeof value === typeof fallback ? value : fallback;
  } catch { return fallback; }
}

export function rememberMeetingPreference(uid, key, value) {
  try { localStorage.setItem('monexus.meetingPrefs.' + uid + '.' + key, JSON.stringify(value)); }
  catch { /* The current call can still use the chosen setting. */ }
}

// A disconnected device may be back for the next meeting. Keep its saved ID.
export async function capturePreferredDevice(id, capture) {
  try { return await capture(id); }
  catch (error) {
    const missing = error.name === 'NotFoundError' || (error.name === 'OverconstrainedError' &&
      (!error.constraint || error.constraint === 'deviceId'));
    if (!id || !missing) throw error;
    return capture('');
  }
}
