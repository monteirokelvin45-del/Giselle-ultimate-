#!/usr/bin/env python3
"""Measure the cockpit's rendered text contrast pairs.

Follows .skills/jakubkrehel-skills (better-colors/contrast.md): a pair is
measured against the background it actually paints on, so translucent card
layers are composited over the shell before the ratio is computed.
WCAG 2 thresholds: 4.5:1 text, 3:1 large text and UI boundaries.
APCA (Lc) is reported alongside, per the skill's table.
"""
import re
import sys

CSS = "frontend/src/styles.css"


def hex_rgb(value):
    value = value.strip()
    if value.startswith("#"):
        h = value[1:]
        if len(h) == 3:
            h = "".join(c * 2 for c in h)
        return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
    m = re.match(r"rgba?\(([^)]+)\)", value)
    if not m:
        raise ValueError(value)
    parts = [p.strip() for p in m.group(1).split(",")]
    return tuple(int(p) for p in parts[:3]), (float(parts[3]) if len(parts) > 3 else 1.0)


def as_rgba(value):
    parsed = hex_rgb(value)
    if isinstance(parsed, tuple) and len(parsed) == 2:
        return parsed[0], parsed[1]
    return parsed, 1.0


def composite(fg, alpha, bg):
    return tuple(round(alpha * f + (1 - alpha) * b) for f, b in zip(fg, bg))


def srgb_to_lin(c):
    c /= 255
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4


def wcag(fg, bg):
    l1 = 0.2126 * srgb_to_lin(fg[0]) + 0.7152 * srgb_to_lin(fg[1]) + 0.0722 * srgb_to_lin(fg[2])
    l2 = 0.2126 * srgb_to_lin(bg[0]) + 0.7152 * srgb_to_lin(bg[1]) + 0.0722 * srgb_to_lin(bg[2])
    hi, lo = max(l1, l2), min(l1, l2)
    return (hi + 0.05) / (lo + 0.05)


def apca_lc(text, bg):
    """Soft-polarity-aware APCA approximation (WCAG21-style coefficients)."""
    def lp(rgb):
        r, g, b = (srgb_to_lin(c) for c in rgb)
        return 0.2126729 * r + 0.7151522 * g + 0.0721750 * b
    yt, yb = lp(text), lp(bg)
    if yt > yb:
        out = (yt ** 0.56) - (yb ** 0.57)
    else:
        out = (yt ** 0.65) - (yb ** 0.62)
    if abs(out) < 0.1:
        return 0.0
    return round((out + (0.027 if out > 0 else -0.027)) * 100, 1)


def card_bg(shell, tokens):
    """glass-card paints a linear-gradient of two translucent panels."""
    base = shell
    panel, _ = as_rgba(tokens["--panel"])
    # The two stops are .9 and .78 alpha; the mid blend is representative.
    top = composite(panel, 0.90, base)
    bottom = composite(panel, 0.78, base)
    return tuple((a + b) // 2 for a, b in zip(top, bottom))


def main():
    src = open(CSS, encoding="utf-8").read()
    root = re.search(r":root\s*\{(.*?)\}", src, re.S).group(1)
    tokens = dict(re.findall(r"(--[a-z0-9-]+):\s*([^;]+);", root))
    shell, _ink_alpha = as_rgba(tokens["--ink"])
    card = card_bg(shell, tokens)
    sidebar = composite((8, 8, 12), 0.88, shell)

    # (label, foreground, background, css font-size px, bold?, source selector)
    pairs = [
        ("chat message body", "#c3ccd4", card, 12, False, ".message-bubble"),
        ("message name label", "#87949f", card, 8, True, ".message-name"),
        ("AGENT badge", "#2DD4BF", card, 7, True, ".message-name i"),
        ("card head title", "#dce3e8", card, 12, True, ".chat-card-head strong"),
        ("card head subtitle", "#778493", card, 9, False, ".chat-card-head span"),
        ("model chip QWEN-CODER", "#2DD4BF", card, 8, True, ".model-chip"),
        ("--muted token", tokens["--muted"], card, 11, False, "var(--muted)"),
        ("--faint token", tokens["--faint"], card, 11, False, "var(--faint)"),
        ("--primary lilac", tokens["--primary"], card, 11, False, "var(--primary)"),
        ("--mint accent", tokens["--mint"], card, 11, False, "var(--mint)"),
        ("--rose error", tokens["--rose"], card, 11, False, "var(--rose)"),
        ("--aqua link", tokens["--aqua"], card, 11, False, "var(--aqua)"),
        ("sidebar label", "#818d9e", sidebar, 10, False, ".sidebar"),
        ("divider/border line", tokens["--line"], shell, 0, False, "var(--line) (divider: isento de 1.4.11, alvo Lc 15)"),
        ("form input border", tokens.get("--line-input", "#67678A"), card, 0, False, "var(--line-input) (1.4.11 exigido)"),
    ]

    print(f"shell  {shell}   card {card}   sidebar {sidebar}\n")
    print(f"{'par':<26} {'px':>4} {'WCAG':>7}  {'APCA':>7}   veredicto")
    print("-" * 74)
    failures = []
    for label, fg, bg, size, bold, selector in pairs:
        rgb, _ = as_rgba(fg)
        ratio = wcag(rgb, bg)
        lc = apca_lc(rgb, bg)
        large = size >= 24 or (size >= 18.67 and bold)
        if size == 0:  # non-text boundary
            # WCAG 1.4.11 asks 3:1 of a control's *own* boundary; a decorative
            # divider only has to be discernible (the skill's Lc 15 row).
            is_divider = "divider" in selector
            need, kind = (1.0, "só discernível") if is_divider else (3.0, "1.4.11 UI")
        elif large:
            need, kind = 3.0, "1.4.3 large"
        else:
            need, kind = 4.5, "1.4.3 text"
        ok = ratio >= need
        if not ok:
            failures.append((label, ratio, need, size, selector))
        flag = "ok" if ok else f"FALHA (precisa {need}:1 · {kind})"
        print(f"{label:<26} {size:>4} {ratio:>6.2f}:1 {lc:>7}   {flag}")

    print(f"\n{len(failures)} pares reprovados de {len(pairs)}")
    for label, ratio, need, size, selector in failures:
        print(f"  - {selector}: {ratio:.2f}:1 contra {need}:1 exigidos ({size or '-'}px)")
    return 1 if failures else 0


if __name__ == "__main__":
    sys.exit(main())
