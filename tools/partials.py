"""MIDI-guided sinusoidal analysis. Input is stereo PCM at 44.1 kHz."""
from dataclasses import dataclass
from pathlib import Path

import mido
import numpy as np
from scipy import fft, signal
from scipy.linalg import hankel

from compare import RATE, db

N, HOP = 4096, 441
STEP = HOP / RATE
HZ = RATE / N
FREQ = np.arange(N//2+1)*HZ
WINDOW = signal.windows.hann(N, sym=False).astype('f')
PITCH = 440*2**((np.arange(128)-69.)/12)


@dataclass
class Note:
    start: float
    key: int
    velocity: int
    end: float   # key up
    damp: float  # pedal-aware release


def read_notes(path: Path, duration):
    notes, down, ringing = [], {}, {}
    t, pedal = 0., False
    for e in mido.MidiFile(path):
        t += e.time
        if t >= duration:
            break
        if e.type == 'control_change' and e.control == 64:
            pedal = e.value >= 64
            if not pedal:
                for note in ringing.values():
                    note.damp = t
                ringing.clear()
        if e.type not in ('note_off', 'note_on'):
            continue
        k = e.note
        if k in down:
            old = down.pop(k)
            old.end = t
            # Score release, even on undamped treble keys. Their free
            # vibration can continue beyond the gap between gestures.
            if pedal:
                ringing[k] = old
            else:
                old.damp = t
        if e.type == 'note_on' and e.velocity:
            if k in ringing:
                ringing.pop(k).damp = t
            note = Note(t, k, e.velocity, duration, duration)
            notes.append(note)
            down[k] = note
    return notes


def expected(key, count):
    f = PITCH[key]
    # A search prior only. Actual frequencies come from the recording.
    b = .0007*(f/440)**1.4 + .0001*55/f
    n = np.arange(1, count+1)
    return f*n*np.sqrt((1+b*n*n)/(1+b))


def score_mask(notes, frames):
    # One bit per possible local peak, including the sound following release.
    mask = np.zeros((frames, N//2+1), bool)
    for note in notes:
        start = max(0, round((note.start-.035)/STEP))
        end = min(frames, round(min(note.damp+.65, note.start+7)/STEP))
        for f in expected(note.key, 18):
            if f > 10500:
                break
            radius = max(1.2, min(PITCH[note.key]*.34, .023*f)/HZ)
            lo, hi = max(1, int(f/HZ-radius)), int(f/HZ+radius+1)
            mask[start:end, lo:hi] = True
    return mask


def peaks(power, allowed):
    """Fractional-bin peaks by quadratic interpolation in log power."""
    center = power[:, 1:-1]
    valid = ((center > power[:, :-2]) & (center >= power[:, 2:])
             & (center > power.max(1, keepdims=True)*1e-5) & allowed[:, 1:-1])
    rows, ids = np.nonzero(valid)
    ids += 1
    a, b, c = np.log(np.maximum(power[rows[:, None], ids[:, None]+[-1, 0, 1]], 1e-18)).T
    delta = np.clip(.5*(a-c)/np.minimum(a-2*b+c, -1e-12), -.5, .5)
    return rows, ids, delta


def subtract(spec, rows, ids, delta):
    """Project each peak onto the local Hann line shape, per ear.

    Retain the strongest peak in any overlapping main lobes. Leave out
    sub-bass peaks too close to DC for a one-sided fit.
    """
    strong = np.zeros(spec.shape[:2], bool)
    strong[rows, ids] = True
    p = (abs(spec)**2).sum(axis=2)
    good = (ids >= 4) & (ids < spec.shape[1]-4)
    for offset in (-2, 2):
        near = np.clip(ids+offset, 0, p.shape[1]-1)
        good &= ~strong[rows, near] | (p[rows, ids] > p[rows, near])
    i, k, shift = rows[good], ids[good], delta[good]
    offsets = np.arange(-3, 4)
    j = k[:, None]+offsets
    d = offsets-shift[:, None]
    # Centred periodic Hann kernel, expressed in bins.
    kernel = (np.sinc(d)+.5*(np.sinc(d-1)+np.sinc(d+1)))*(-1.)**offsets
    projection = kernel / (kernel**2).sum(1, keepdims=True)
    amplitude = (spec[i[:, None], j]*projection[:, :, None]).sum(1)
    residual = spec.copy()
    np.add.at(residual, (i[:, None], j), -amplitude[:, None]*kernel[:, :, None])
    return residual


def spectrum(x, notes, listen=None):
    """Frame features and sinusoidal remainder, in bounded FFT batches."""
    frames = len(x)//HOP + 1
    gate = score_mask(notes, frames)
    padded = np.pad(x, ((N//2, N//2), (0, 0)))
    windows = np.lib.stride_tricks.sliding_window_view(padded, N, axis=0)[::HOP]
    if listen is not None:
        lo, hi = (int(round(v*RATE)) for v in listen)
        audio = np.zeros((hi-lo, 2), 'f')
    else:
        audio = None
    prev = None
    curves, lines = [], []
    for j in range(0, frames, 100):
        block = windows[j:j+100].transpose(0, 2, 1)
        spec = fft.rfft(block*WINDOW[None, :, None], axis=1)
        power = (abs(spec)**2).mean(axis=2)
        rows, ids, delta = peaks(power, gate[j:j+len(spec)])
        residual = subtract(spec, rows, ids, delta)
        if audio is not None and j*HOP-N//2 < hi and (j+len(spec))*HOP+N//2 > lo:
            waves = fft.irfft(residual, axis=1)
            for i, w in enumerate(waves):
                t = (i+j)*HOP-N//2-lo
                a, b = max(0, -t), min(N, len(audio)-t)
                if b > a:
                    audio[t+a:t+b] += w[a:b]*WINDOW[a:b, None]*(HOP/(WINDOW@WINDOW))
        # Store sparse peaks. Correct scalloping at fractional bins.
        w = np.sinc(delta)+.5*(np.sinc(delta-1)+np.sinc(delta+1))
        line_db = db(power[rows, ids]*(4/N)**2/w**2)
        cuts = np.searchsorted(rows, np.arange(1, len(spec)))
        lines.extend(np.split(np.column_stack(((ids+delta)*HZ, line_db)), cuts))
        band = slice(3, int(10000/HZ))
        u, f = power[:, band], FREQ[band]
        total = u.sum(1).clip(1e-12)
        share = u/total[:, None]
        centroid = share@f
        spread = np.sqrt(np.maximum(0, share@(f*f)-centroid**2))
        flat = np.mean(db(u / total[:, None]), axis=1)+10*np.log10(len(f))
        mag = np.sqrt(share)
        flux = np.linalg.norm(np.diff(mag, axis=0, prepend=mag[:1] if prev is None else prev), axis=1)
        prev = mag[-1:]
        lr = (spec[:, band, 0]*spec[:, band, 1].conj()).real.sum(1)/total
        rest = (abs(residual[:, band])**2).mean(2).sum(1)
        curves.append(np.column_stack([db(total*2/(N*(WINDOW@WINDOW))), centroid,
                                       spread, flat, flux, lr, db(rest/total)]))
    return np.vstack(curves), lines, audio


def partials(lines, note, count=8):
    """Track local peaks across attack, sustain and release of one MIDI note."""
    target = expected(note.key, count)
    width = np.maximum(5., np.minimum(PITCH[note.key]*.32, .023*target))
    idx = round(note.start/STEP)
    length = min(len(lines)-idx, round((note.damp-note.start+.35)/STEP), 600)
    result = np.full((max(0, length), count, 2), np.nan)
    for frame, candidates in enumerate(lines[idx:idx+length]):
        if not len(candidates):
            continue
        delta = abs(candidates[:, 0, None]-target)
        score = np.where(delta < width, candidates[:, 1, None]-6*(delta/width)**2, -np.inf)
        best = score.argmax(axis=0)
        good = np.isfinite(score.max(axis=0))
        result[frame, good] = candidates[best[good]]
    return result


def fit_stiffness(freq):
    """Fit f_n^2/n^2 = f_ideal^2 (1+B n^2) with a robust pairwise slope."""
    n = np.arange(1, len(freq)+1)
    ix = np.isfinite(freq)
    if ix.sum() < 4 or not ix[0]:
        return None
    x, y = n[ix]**2, (freq[ix]/n[ix])**2
    i, j = np.triu_indices(len(x), 1)
    slope = np.median((y[j]-y[i])/(x[j]-x[i]))
    base = np.median(y-slope*x)
    if base <= 0 or not 0 <= slope/base < .02:
        return None
    return slope/base


def esprit(z, fs, rank=None):
    """Joint stereo ESPRIT on a decimated complex partial envelope."""
    if len(z) < 20 or np.max(abs(z)) < 1e-9:
        return []
    m = min(110, len(z)//3)
    h = np.hstack([hankel(c[:m], c[m-1:]) for c in z.T])
    vals, basis = np.linalg.eigh(h@h.conj().T)
    # Limit model order. Weak or inseparable modes need not be present.
    r = rank or min(4, max(1, np.sum(vals > vals[-1]*.001)))
    u = basis[:, -r:]
    poles = np.linalg.eigvals(np.linalg.lstsq(u[:-1], u[1:], rcond=None)[0])
    poles = poles[(abs(poles) > .2) & (abs(poles) <= 1.001)]
    design = poles[None, :]**np.arange(len(z))[:, None]
    weights = np.linalg.lstsq(design, z, rcond=None)[0]
    strength = np.linalg.norm(weights, axis=1)*np.linalg.norm(design, axis=0)/np.sqrt(len(z))
    modes = []
    for i in np.argsort(-strength):
        modes.append(dict(hz=float(np.angle(poles[i])*fs/(2*np.pi)),
                          loss=float(-20*np.log10(abs(poles[i]))*fs),
                          amplitude=float(strength[i])))
    return modes


def inspect_tone(x, start, length, fundamental, count=8):
    """For isolated notes only. Filter, heterodyne, decimate, then fit poles."""
    y = x[round(start*RATE):round((start+length)*RATE)]
    if len(y) < RATE*.7:
        return []
    # Coarse estimate across the first 0.65 s captures stretched partials.
    a = y[2205:28665]
    p = (abs(fft.rfft(a*signal.windows.hann(len(a))[:, None], n=RATE*2, axis=0))**2).mean(1)
    # Downsample once while keeping all analysis bands below Nyquist.
    mono_pair = signal.resample_poly(y, 1, 3, axis=0)
    t = np.arange(len(mono_pair)) / (RATE/3)
    result = []
    for n in range(1, count+1):
        f = n*fundamental
        if f > 6200:
            break
        span = min(.38*fundamental, max(5, .026*f))
        lo, hi = round(2*(f-span)), round(2*(f+span))
        idx = lo+p[lo:hi].argmax()
        if p[idx] < p.max()*1e-5:
            continue
        center = idx/2
        base = mono_pair*np.exp(-2j*np.pi*center*t[:, None])
        z = 2*signal.resample_poly(base, 1, 147, axis=0)
        z = signal.sosfiltfilt(signal.butter(5, 14, fs=100, output='sos'), z, axis=0)
        envelope = db(np.mean(abs(z)**2, axis=1))
        end = min(len(z)-8, max(50, np.flatnonzero(envelope >= envelope.max()-40)[-1]+1))
        segment = z[10:end]
        modes = esprit(segment, 100)
        modes = [m for m in modes if abs(m['hz']) < 8 and m['loss'] >= 0]
        if not modes:
            continue
        for mode in modes:
            mode['hz'] += center
        # Do not claim a beat rate based merely on an unresolved short clip.
        beat = None
        if len(modes) >= 2 and modes[1]['amplitude'] > .1*modes[0]['amplitude']:
            rate = abs(modes[0]['hz']-modes[1]['hz'])
            if rate*len(segment)/100 >= 1.5:
                beat = rate
        def decay(y):
            return float(-100*np.polyfit(np.arange(len(y)), y, 1)[0]) if len(y) >= 15 else None
        # Estimate departure from piecewise exponential decay.
        body = envelope[10:end]
        grid = np.arange(len(body))/100
        trend = np.column_stack([np.ones_like(grid), grid, np.maximum(grid-.45, 0)])
        dev = body-trend@np.linalg.lstsq(trend, body, rcond=None)[0]
        result.append(dict(n=n, modes=modes, beat=beat, ripple=float(np.std(dev)),
                           early=decay(envelope[8:min(end, 55)]), late=decay(envelope[55:end]),
                           level=envelope[::2].round(2).tolist()))
    return result
