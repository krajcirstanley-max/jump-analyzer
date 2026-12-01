// The copy of a clip the app plays (2026-11-18, Stanley: "ako pretáčať video aby nesekalo"). The
// camera's file has a keyframe every 116 frames, so every frame-exact seek decodes up to 115
// frames; the native side writes H.264 with a keyframe every 4 frames and no B-frames
// (SprintCamera.viewCopy). The original still goes to the server.
export async function viewCopy(path, cap = globalThis.Capacitor) {
  if (!path || !cap?.isNativePlatform?.() || !cap.nativePromise) return null;
  try {
    const r = await cap.nativePromise('SprintCamera', 'viewCopy', { path });
    if (!r?.path) return null;
    const res = await fetch(cap.convertFileSrc(r.path));
    if (!res.ok) return null;   // an error page must never be kept as the clip to play
    const blob = await res.blob();
    return blob.size > 1000 ? new File([blob], 'view.mp4', { type: 'video/mp4' }) : null;
  } catch (e) { console.warn('view copy failed', e); return null; }
}
// a File read from a native path keeps the path, so the copy can be made from it later
export const withPath = (file, path) => { try { file.nativePath = path; } catch { /* frozen */ } return file; };

// Videos from Photos as the original files (SprintCamera.pickVideo, PHPicker .current), so a 240 fps
// slow-motion clip stays 240 fps. The web file input hands iOS's re-encoded copy without the slow
// frames, at 30 fps (2026-12-01, Stanley: "keď 240 FPS tak je to 240 FPS"). null off the phone.
export async function pickOriginals(cap = globalThis.Capacitor) {
  if (!cap?.isNativePlatform?.() || !cap.nativePromise) return null;
  const files = (await cap.nativePromise('SprintCamera', 'pickVideo', { limit: 0 }))?.files ?? [];
  const out = [];
  for (const f of files) {
    try {
      const blob = await (await fetch(cap.convertFileSrc(f.path))).blob();
      out.push(withPath(new File([blob], f.name || `video-${Date.now()}.mov`, { type: blob.type || 'video/quicktime', lastModified: f.recordedAt || Date.now() }), f.path));
    } catch (e) { console.warn('picked video unreadable', e); }
  }
  return out;
}

// The drop jump alone from a clip over 3.5 s (SprintCamera.trimJump): only standing still is cut,
// written like the watching copy, so it is uploaded, kept and played as the clip. null when the
// clip is short or the phone can't cut it.
// stamp: the filming time the cut keeps as its lastModified (the record's time and dedupe read it)
export async function trimJump(path, cap = globalThis.Capacitor, onProgress = null, stamp = Date.now()) {
  if (!path || !cap?.isNativePlatform?.() || !cap.nativePromise) return null;
  let sub = null;
  try {
    if (onProgress && cap.addListener) sub = await cap.addListener('SprintCamera', 'trimProgress', d => onProgress(d?.p ?? 0));
    const r = await cap.nativePromise('SprintCamera', 'trimJump', { path });
    if (!r?.trimmed) return null;
    const blob = await (await fetch(cap.convertFileSrc(r.path))).blob();
    // a copy of the filmed frames since 2026-12-01 (passthrough), so a QuickTime file like the original
    return { file: new File([blob], 'rsi.mov', { type: 'video/quicktime', lastModified: stamp }), from: r.from, to: r.to, dur: r.dur };
  } catch (e) { console.warn('trim failed', e); return null; }
  finally { try { sub?.remove?.(); } catch { /* gone */ } }
}

// A stretch of a clip by time, in s (SprintCamera.trimRange), written like the watching copy. The
// first frame kept is the first one at or after `from`, so times in the cut clip are `from` less.
export async function trimRange(path, from, to, cap = globalThis.Capacitor, stamp = Date.now()) {
  if (!path || !cap?.isNativePlatform?.() || !cap.nativePromise) return null;
  try {
    const r = await cap.nativePromise('SprintCamera', 'trimRange', { path, from, to });
    const blob = await (await fetch(cap.convertFileSrc(r.path))).blob();
    return { file: withPath(new File([blob], 'cut.mp4', { type: 'video/mp4', lastModified: stamp }), r.path), from: r.from, to: r.to };
  } catch (e) { console.warn('trim failed', e); return null; }
}
