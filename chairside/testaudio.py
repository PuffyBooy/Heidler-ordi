"""Künstliches Stereosignal für die Tests: links Ärzt:in, rechts Patient:in, der jeweils andere Kanal
bekommt leises Übersprechen (−18 dB), wie bei zwei Ansteckmikros im selben Raum."""

from __future__ import annotations

import numpy as np

from chairside.audio import ZIEL_RATE

UEBERSPRECHEN = 10 ** (-18 / 20)
PAUSE_S = 0.6


def baue_stereo(teile: list[tuple[str, np.ndarray]]) -> np.ndarray:
    """teile: (sprecher, mono) → Stereo mit Übersprechen und Pausen."""
    pause = np.zeros(int(PAUSE_S * ZIEL_RATE), dtype=np.float32)
    links: list[np.ndarray] = [pause]
    rechts: list[np.ndarray] = [pause]
    for sprecher, mono in teile:
        haupt, neben = (links, rechts) if sprecher != "patient" else (rechts, links)
        haupt.append(mono * 0.7)
        neben.append(mono * 0.7 * UEBERSPRECHEN)
        links.append(pause)
        rechts.append(pause)
    l_, r_ = np.concatenate(links), np.concatenate(rechts)
    rauschen = np.random.default_rng(0).normal(0, 0.002, size=(len(l_), 2)).astype(np.float32)
    stereo: np.ndarray = np.stack([l_, r_], axis=1) + rauschen
    return stereo
