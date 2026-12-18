"""warp - thin-plate spline and convex-hull helpers for skin_plate.py (numpy only, testable without Blender)."""
import numpy as np


def tps_fit(src, dst):
    """Thin-plate spline from src (N, 2) to dst (N, 2); returns an evaluator."""
    src = np.asarray(src, float)
    n = len(src)

    def basis(q):
        d = np.sum((q[:, None] - src[None]) ** 2, 2)
        return np.column_stack([d * np.log(d + 1e-12), np.ones(len(q)), q])

    m = np.zeros((n + 3, n + 3))
    m[:n] = basis(src)
    m[n:, :n] = m[:n, n:].T
    rhs = np.pad(np.asarray(dst, float), ((0, 3), (0, 0)))
    try:
        coeff = np.linalg.solve(m, rhs)          # exact interpolation through every landmark
    except np.linalg.LinAlgError:
        # Duplicate or collinear landmarks make the system singular; fall back to least squares
        # and let the printed residual show the misfit.
        coeff = np.linalg.lstsq(m, rhs, rcond=None)[0]
    return lambda q: np.concatenate([basis(b) @ coeff for b in np.array_split(np.asarray(q, float),
                                                                              max(1, len(q) // 4096))])


def hull(points):
    pts = sorted(map(tuple, points))
    def cross(o, a, b):
        return (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0])
    lower, upper = [], []
    for p in pts:
        while len(lower) >= 2 and cross(lower[-2], lower[-1], p) <= 0:
            lower.pop()
        lower.append(p)
    for p in reversed(pts):
        while len(upper) >= 2 and cross(upper[-2], upper[-1], p) <= 0:
            upper.pop()
        upper.append(p)
    return np.array(lower[:-1] + upper[:-1])


def outside_distance(q, poly):
    """Distance from each point to a convex CCW polygon; 0 inside."""
    a, b = poly, np.roll(poly, -1, 0)
    e = b - a
    rel = q[:, None] - a[None]
    side = e[None, :, 0] * rel[..., 1] - e[None, :, 1] * rel[..., 0]
    inside = np.all(side >= 0, 1)
    t = np.clip(np.sum(rel * e[None], 2) / np.sum(e * e, 1)[None], 0, 1)
    near = a[None] + t[..., None] * e[None]
    d = np.sqrt(np.sum((q[:, None] - near) ** 2, 2)).min(1)
    return np.where(inside, 0.0, d)
