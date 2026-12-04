# Exact touchdown and toe-off frames of the last contacts and the landing, from the pixels of the shoe
# against the ground (2026-12-04). The pose and the step pass put the edges 2-5 frames off at 120 fps
# (Stanley: "Sú tam posuny plus mínus 2-3 snímky"; Miška's take-off read 876-899 against 881-900 in
# ground-registered zooms, its contact 0.16 s instead of 0.19).
#   touchdown = the first frame the foot is on the ground, toe-off = the last frame it is on it.
#
# Per contact:
#  1. Ground registration. The middle frame m is one where the named foot is the lower one and its
#     heel and toe agree with the frames beside it (the pose swaps legs now and then). The track under
#     the foot is followed from m with Lucas-Kanade, then each frame's window of track (9 foot lengths
#     wide, from 1.2 above the sole to 2.2 below, legs masked) is matched onto m's with ECC. Features
#     on the hall behind gave the ground 1-2 px a frame off (parallax); phase correlation jumped by
#     8-22 px when the foot was in the strip.
#  2. Shoe motion. Corners inside the shoe outline (from the pose heel, toe and ankle of the foot
#     nearest the planted spot), less those that are the ground showing through (the same spot looks
#     the same in a frame with no foot on it: track, lane line, a cone beside the toe), tracked to the
#     next frame, kept when they track back; minus the ground's own motion. D = median vertical motion of the lowest points, Z = the smallest |vertical
#     motion| over the lower half.
#  3. Touchdown: walk back from m while some lower point is still (Z <= 1.2 px). Toe-off: walk forward
#     from m until the lowest points rise (D < -1.5 px): that frame is the last one on the ground.
# A refined edge more than 0.06 s from where it started, or a toe-off not after its touchdown, is
# dropped and the old edge stands.
#
# stdin: {"path": raw RGBA frames | "dir": folder of NNNN.jpg, "W", "H", "fps",
#         "kp": {f: [x, y, conf] * 21}, "contacts": [{"id", "foot": "l"|"r"|"both", "td", "to"}]}
# stdout: {id: {"td", "to", "m"} | {"error"}}  ("both": the landing, the earlier touchdown of the feet)
import sys, json
import numpy as np
import cv2

DEBUG = None
J = ['nose', 'lear', 'rear', 'lsho', 'rsho', 'lelb', 'relb', 'lwri', 'rwri', 'lhip', 'rhip', 'lknee', 'rknee',
     'lank', 'rank', 'lheel', 'rheel', 'lbigtoe', 'rbigtoe', 'lsmalltoe', 'rsmalltoe']


class Clip:
    def __init__(s, q):
        s.kps = {int(k): v for k, v in q['kp'].items()}
        s.W, s.H = q.get('W'), q.get('H')
        s.dir = q.get('dir')
        s.raw = np.memmap(q['path'], dtype=np.uint8, mode='r') if q.get('path') else None
        s.cache = {}

    def kp(s, i, n):
        k = s.kps.get(i)
        j = J.index(n)
        return np.array([k[j * 3], k[j * 3 + 1]], float) if k and k[j * 3 + 2] >= 0.3 else None

    def color(s, i):
        if i not in s.cache:
            if s.raw is not None:
                size = s.W * s.H * 4
                if (i + 1) * size > s.raw.size or i < 0:
                    raise IndexError(i)
                img = cv2.cvtColor(np.asarray(s.raw[i * size:(i + 1) * size]).reshape(s.H, s.W, 4), cv2.COLOR_RGBA2BGR)
            else:
                img = cv2.imread(f'{s.dir}/{i:04d}.jpg', cv2.IMREAD_COLOR)
                if img is None:
                    raise IndexError(i)
            if len(s.cache) > 40:
                s.cache.pop(next(iter(s.cache)))
            s.cache[i] = (img, cv2.cvtColor(img, cv2.COLOR_BGR2GRAY))
        return s.cache[i][0]

    def grey(s, i):
        s.color(i)
        return s.cache[i][1]


def other(foot):
    return 'l' if foot == 'r' else 'r'


def register(c, foot, td0, to0, pad=12):
    def ft(i):
        hh, tt = c.kp(i, foot + 'heel'), c.kp(i, foot + 'bigtoe')
        return None if hh is None or tt is None else (hh, tt)
    mid = (td0 + to0) // 2
    cands = sorted(range(td0 + 2, to0 - 1), key=lambda i: abs(i - mid)) or [mid]
    m = None
    for i in cands:
        a, b, cc = ft(i - 1), ft(i), ft(i + 1)
        if not (a and b and cc):
            continue
        tol = 0.25 * np.linalg.norm(b[0] - b[1]) + 6
        oh, ot = c.kp(i, other(foot) + 'heel'), c.kp(i, other(foot) + 'bigtoe')
        lower = oh is None or ot is None or max(b[0][1], b[1][1]) >= max(oh[1], ot[1]) - 2
        if lower and all(np.linalg.norm(b[k] - a[k]) < tol and np.linalg.norm(b[k] - cc[k]) < tol for k in (0, 1)):
            m = i
            break
    if m is None:
        m = mid
    h_, t_ = c.kp(m, foot + 'heel'), c.kp(m, foot + 'bigtoe')
    if h_ is None or t_ is None:
        raise ValueError('no foot at the middle frame')
    P0 = np.array([(h_[0] + t_[0]) / 2, max(h_[1], t_[1])])
    fl = max(40.0, float(np.linalg.norm(h_ - t_)))
    A, B = td0 - pad, to0 + pad

    def lkmove(f, p):
        g0, g1 = c.grey(f), c.grey(f + 1)
        H, W = g0.shape
        x, y = int(p[0]), int(p[1])
        msk = np.zeros((H, W), np.uint8)
        msk[max(0, min(H - 1, y + 6)):max(0, min(H, y + int(2.5 * fl))), max(0, x - int(6 * fl)):max(0, min(W, x + int(6 * fl)))] = 255
        gp = cv2.goodFeaturesToTrack(g0, 200, 0.005, 5, mask=msk)
        if gp is None or len(gp) < 6:
            return np.zeros(2)
        p1, st, _ = cv2.calcOpticalFlowPyrLK(g0, g1, gp, None, winSize=(21, 21), maxLevel=3)
        ok = st.ravel() == 1
        return np.median((p1 - gp).reshape(-1, 2)[ok], axis=0) if ok.sum() >= 5 else np.zeros(2)

    pos = {m: P0.copy()}
    for f in range(m, B):
        pos[f + 1] = pos[f] + lkmove(f, pos[f])
    for f in range(m, A, -1):
        pos[f - 1] = pos[f] - lkmove(f - 1, pos[f])
    RW, RH, RY = int(9 * fl), int(3.4 * fl), int(1.2 * fl)

    def win(i):
        p = pos[i]
        return cv2.getRectSubPix(c.grey(i).astype(np.float32), (RW, RH), (float(p[0]), float(p[1] - RY + RH / 2)))

    def legmask(i):
        mk = np.full((RH, RW), 255, np.uint8)
        p = pos[i]
        ox, oy = p[0] - RW / 2, p[1] - RY
        for side in 'lr':
            pts = [q for q in (c.kp(i, side + n) for n in ('knee', 'ank', 'heel', 'bigtoe')) if q is not None]
            for a, b in zip(pts, pts[1:]):
                cv2.line(mk, (int(a[0] - ox), int(a[1] - oy)), (int(b[0] - ox), int(b[1] - oy)), 0, int(0.55 * fl))
            for q in pts:
                cv2.circle(mk, (int(q[0] - ox), int(q[1] - oy)), int(0.45 * fl), 0, -1)
        mk[:int(0.15 * RH)] = 0
        return mk

    T, TM = win(m), legmask(m)
    for i in range(A, B + 1):
        if i == m:
            continue
        w = np.eye(2, 3, dtype=np.float32)
        try:
            _, w = cv2.findTransformECC(T, win(i), w, cv2.MOTION_TRANSLATION,
                                        (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 60, 1e-4), cv2.bitwise_and(TM, legmask(i)), 3)
            if abs(w[0, 2]) < 10 and abs(w[1, 2]) < 10:
                pos[i] = pos[i] + w[:, 2]
        except cv2.error:
            pass
    return dict(m=m, fl=fl, A=A, B=B, pos=pos)


def edges(c, foot, td0, to0):
    r = register(c, foot, td0, to0)
    pos, m = r['pos'], r['m']
    D, Z, L = {}, {}, {}
    for f in range(r['A'], r['B']):
        gd = pos[f + 1] - pos[f]
        g0, g1 = c.grey(f), c.grey(f + 1)
        best = None
        for side in 'lr':
            hh, tt = c.kp(f, side + 'heel'), c.kp(f, side + 'bigtoe')
            if hh is None or tt is None:
                continue
            dd = np.linalg.norm((hh + tt) / 2 - pos[f] + [0, 10])
            if best is None or dd < best[0]:
                best = (dd, side)
        sd = best[1] if best else foot
        heel, toe, ank = c.kp(f, sd + 'heel'), c.kp(f, sd + 'bigtoe'), c.kp(f, sd + 'ank')
        if heel is None or toe is None:
            continue
        poly = np.array([heel + [-12, 14], toe + [14, 16], toe + [10, -18], (ank if ank is not None else heel) + [0, -10], heel + [-14, -10]], np.int32)
        sm = np.zeros(g0.shape, np.uint8)
        cv2.fillPoly(sm, [poly], 255)
        sp = cv2.goodFeaturesToTrack(g0, 150, 0.002, 2, mask=sm)
        if sp is None:
            continue
        sp = sp.reshape(-1, 2)
        # Points that are the ground showing through the outline, not the shoe: the track, a lane line,
        # a cone beside the foot. They stand still while the shoe lifts off (Miska's third contact from
        # the board read 841 against 838 in the zoom: the cone next to her toe). A point is ground when
        # the same spot of ground looks the same in a frame with no foot on it: the first or the last
        # frame of the window, moved by the ground registration (the better of the two, as the other
        # foot may be over it in one). Dropped when enough shoe points remain.
        H_, W_ = g0.shape
        diffs = []
        for P in (r['A'], r['B']):
            gp = c.grey(P)
            sh = pos[P] - pos[f]
            dd = []
            for (x, y) in sp:
                x0, y0, x1, y1 = int(x), int(y), int(x + sh[0]), int(y + sh[1])
                if min(x0, x1) < 4 or min(y0, y1) < 4 or max(x0, x1) >= W_ - 4 or max(y0, y1) >= H_ - 4:
                    dd.append(1e9)
                    continue
                dd.append(float(np.mean(np.abs(g0[y0 - 3:y0 + 4, x0 - 3:x0 + 4].astype(np.float32) - gp[y1 - 3:y1 + 4, x1 - 3:x1 + 4]))))
            diffs.append(dd)
        shoe = np.minimum(*map(np.array, diffs)) > 14
        if shoe.sum() < 5:
            shoe[:] = True
        sp = sp[shoe].reshape(-1, 1, 2).astype(np.float32)
        p1, st, _ = cv2.calcOpticalFlowPyrLK(g0, g1, sp, None, winSize=(9, 9), maxLevel=3)
        bk, st2, _ = cv2.calcOpticalFlowPyrLK(g1, g0, p1, None, winSize=(9, 9), maxLevel=3)
        ok = (st.ravel() == 1) & (st2.ravel() == 1) & (np.linalg.norm((bk - sp).reshape(-1, 2), axis=1) < 0.6)
        p0, q = sp.reshape(-1, 2)[ok], p1.reshape(-1, 2)[ok]
        if not len(p0):
            continue
        rel = q - p0 - gd
        if DEBUG and f in DEBUG:
            lo = p0[:, 1] >= p0[:, 1].max() - 6
            print(f, 'low', np.round(p0[lo]).astype(int).tolist()[:6], np.round(rel[lo, 1], 1).tolist()[:6], file=sys.stderr)
        low = p0[:, 1] >= p0[:, 1].max() - 6
        half = p0[:, 1] >= np.median(p0[:, 1])
        D[f] = float(np.median(rel[low, 1]))
        Z[f] = float(np.min(np.abs(rel[half, 1])))
        L[f] = float(p0[:, 1].max() - pos[f][1])   # the shoe's lowest point below the planted spot's level
    if m not in D:
        raise ValueError('shoe not tracked at the middle frame')
    k = m
    while k - 1 in Z and Z[k - 1] <= 1.2:
        k -= 1
    td = k
    k = m
    while k in D and not (D[k] < -1.5):
        k += 1
    return dict(td=td, to=k, m=m, toOpen=k not in D, D=D, Z=Z, L=L, fl=r['fl'])


def main():
    cv2.setNumThreads(1)
    q = json.load(sys.stdin)
    c = Clip(q)
    reach = max(3, round(0.06 * q.get('fps', 120)))
    out = {}
    for ct in q['contacts']:
        try:
            if ct['foot'] == 'both':
                # The landing: the foot sinks on into the sand after it touches, so no point of the shoe
                # stands still. The first frame on the sand is where the fall brakes hard: the shoe's
                # lowest points move under half as fast down to the next frame as they fell over the
                # frames before (Stanley 30 Nov: 9.1 px -> -0.3 at 799; Miska 4 Dec: 6.7 -> 2.3 at 971).
                # Whichever foot reaches the sand first.
                got = []
                for f in 'lr':
                    try:
                        e = edges(c, f, ct['td'], ct['td'] + 5)
                        D, L = e['D'], e['L']
                    except (ValueError, IndexError, cv2.error):
                        continue
                    for k in range(ct['td'] - reach, ct['td'] + reach + 1):
                        fall = max([D[j] for j in (k - 1, k - 2, k - 3) if j in D] or [0])
                        # and the shoe down at the sand, not braking in the air (a blurred frame, 793)
                        if k in D and fall >= 3 and D[k] < 0.5 * fall and L[k] >= -0.3 * e['fl']:
                            got.append(k)
                            break
                if not got:
                    raise ValueError('landing not found')
                out[ct['id']] = {'td': min(got)}
                continue
            e = edges(c, ct['foot'], ct['td'], ct['to'])
            res = {'m': e['m']}
            if abs(e['td'] - ct['td']) <= reach:
                res['td'] = e['td']
            if not e['toOpen'] and abs(e['to'] - ct['to']) <= reach and e['to'] > res.get('td', ct['td']):
                res['to'] = e['to']
            out[ct['id']] = res
        except (ValueError, IndexError, cv2.error) as ex:
            out[ct['id']] = {'error': str(ex)[:200]}
    json.dump(out, sys.stdout)


if __name__ == '__main__':
    main()
