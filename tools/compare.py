"""Compare matched, synchronous renders locally. Requires ffmpeg, Node and NumPy."""
import argparse
import json
from pathlib import Path
import re
import subprocess
import numpy as np

ROOT = Path(__file__).resolve().parents[1]
RATE = 44100


def tracks():
    code = 'import {tracks} from "./comparisons.js"; console.log(JSON.stringify(tracks))'
    return json.loads(subprocess.check_output(
        ['node', '--input-type=module', '-e', code], cwd=ROOT))


def decode(path, seconds):
    cmd = ['ffmpeg', '-hide_banner', '-t', str(seconds), '-i', path]
    result = subprocess.run(cmd + ['-af', 'ebur128=framelog=verbose', '-f', 'null', '-'],
                            capture_output=True, text=True, check=True)
    loudness = float(re.findall(r'I:\s+(-?[\d.]+) LUFS', result.stderr)[-1])
    raw = subprocess.check_output(cmd + ['-loglevel', 'error', '-ac', '2',
                                         '-ar', str(RATE), '-f', 'f32le', '-'])
    x = np.frombuffer(raw, '<f4').reshape(-1, 2)
    if len(x) < RATE * seconds - 1 or not np.isfinite(loudness):
        raise ValueError(f'Incomplete or silent clip {path}')
    return x * 10**((-23 - loudness)/20), loudness


def db(power):
    return 10*np.log10(np.maximum(power, 1e-12))


def features(x, frames, stereo=None):
    # Half-overlapping Hann windows, summed stereo power. Merge narrow
    # low bands that cannot be resolved by this window.
    n = len(x)//(frames//2) - 1
    windows = np.lib.stride_tricks.sliding_window_view(x, frames, axis=0)[::frames//2][:n]
    window = np.hanning(frames).astype('f')
    edges = np.unique(np.round(31.25 * 2**(np.arange(28)/3) * frames/RATE).astype(int))
    result = []
    for j in range(0, len(windows), 256):
        spec = np.fft.rfft(windows[j:j+256] * window)
        denom = frames * (window**2).sum() / 2
        power = (abs(spec)**2).mean(axis=1) / denom
        if stereo is not None:
            # Accumulate cross-power in the same bands, retaining sign.
            cross = (spec[:, 0] * spec[:, 1].conj()).real.sum(axis=0) / denom
            stereo.append(np.add.reduceat(cross, edges)[:-1])
        result.append(np.add.reduceat(power, edges, axis=1)[:, :-1])
    return np.vstack(result)


def errors(reference, render):
    envelope, spectrum = [], []
    left, right = [], []
    for frames in (1024, 4096):
        a = features(reference, frames, left if frames == 4096 else None)
        b = features(render, frames, right if frames == 4096 else None)
        level = db(a.sum(axis=1))
        active = level > np.percentile(level, 95) - 35
        envelope.append(np.abs(level - db(b.sum(axis=1)))[active].mean())
        # Floor bands 45 dB below the instantaneous reference energy.
        # Root-power weighting gives audible harmonics more weight than
        # near-silence, including harmonics present only in the simulation.
        floor = level[:, None] - 45
        diff = np.maximum(db(a), floor) - np.maximum(db(b), floor)
        weight = np.sqrt(a+b)
        spectral = (np.abs(diff)*weight).sum(axis=1) / np.maximum(weight.sum(axis=1), 1e-9)
        spectrum.append(spectral[active].mean())
    # Compare L/R similarity 2*Re(L R*)/(|L|²+|R|²) over the excerpt.
    # Normalise each band independently so gain alone cannot improve it.
    pa, pb = a.sum(axis=0), b.sum(axis=0)
    ref_lr = np.sum(left, axis=0) / np.maximum(pa, 1e-12)
    sim_lr = np.sum(right, axis=0) / np.maximum(pb, 1e-12)
    spatial = np.average(np.abs(ref_lr-sim_lr), weights=np.sqrt(pa+1e-12))
    return np.mean(envelope), np.mean(spectrum), spatial


def decay_error(key, reference, render):
    # MIDI times for the six chord endings in 183 (last key or CC64 up)
    # and the isolated low D in 964. Include quiet frames throughout.
    if key == '183':
        spans = [(t, 1.2) for t in (1.12, 4.53, 8.18, 11.95, 15.05, 19.43)]
    elif key == '964':
        spans = [(14.09, 5.)]
    # Exposed releases in the two dry sonatas. The longer gaps allow
    # measurement well below the normal active-frame threshold.
    elif key == '118':
        spans = [(44.04, 1.1)]
    elif key == '959':
        spans = [(67.81, 1.25)]
    else:
        return
    width = RATE//20
    values = []
    for t, seconds in spans:
        start = round(t*RATE)
        count = min(round(seconds*20), (len(reference)-start)//width)
        if count <= 0:
            continue
        def levels(x):
            frames = x[start:start+width*count].reshape(count, width, 2)
            return db(np.mean(frames**2, axis=(1, 2)))
        values.append(np.mean(np.abs(levels(reference)-levels(render))))
    return np.mean(values) if values else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--seconds', type=int, help='Limit each excerpt to its opening seconds')
    parser.add_argument('renders', nargs='*', default=['pianosim'],
                        help='WAV stems beside reference, or directories containing <id>.wav')
    args = parser.parse_args()
    totals = {name: [] for name in args.renders}
    print('Track       Render     Δ LUFS     Envelope MAE    Band MAE   L/R MAE   Decay MAE')
    for key, _, _, duration, *_ in tracks():
        seconds = min(duration, args.seconds or duration)
        folder = ROOT / 'references' / ('schubert' if key == 'schubert' else 'pairs/'+key)
        ref, level = decode(folder / ('pianoteq.mp3' if key == 'schubert' else 'pianoteq.wav'), seconds)
        for name in args.renders:
            path = Path(name)/f'{key}.wav' if Path(name).is_dir() else folder/f'{name}.wav'
            x, loudness = decode(path, seconds)
            length = min(len(ref), len(x))
            env, spec, spatial = errors(ref[:length], x[:length])
            totals[name].append([env, spec, spatial])
            tail = decay_error(key, ref[:length], x[:length])
            extra = '' if tail is None else f' {tail:9.2f} dB'
            print(f'{key:8} {Path(name).name:>10} {loudness-level:9.1f} {env:12.2f} dB {spec:8.2f} dB {spatial:8.3f}{extra}')
    for name, rows in totals.items():
        env, spec, spatial = np.mean(rows, axis=0)
        print(f'{"Mean":8} {Path(name).name:>10} {"":9} {env:12.2f} dB {spec:8.2f} dB {spatial:8.3f}')


if __name__ == '__main__':
    main()
