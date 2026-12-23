"""Bounded joint voicing search using the actual WASM string model."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import subprocess

import numpy as np
from scipy import signal, fft
from scipy.optimize import lsq_linear

from compare import ROOT, RATE, decode, tracks
from auditory import CENTERS

# Fixed prefixes for fitting. The remainder of the long pieces, the
# Beethoven and two short pieces are excluded, as are all CHECKS clips.
TRAIN = [('118', 13), ('297', 13), ('schubert', 12), ('964', 20), ('183', 10)]
VALIDATE = [('959', 20), ('73', 19), ('140', 10)]


def node(*args, data=None):
    return subprocess.check_output(['node', 'tools/search-render.mjs', *args],
                                   cwd=ROOT, input=json.dumps(data).encode())


def room():
    ir = np.frombuffer(node('room'), '<f4').reshape(2, 2, -1)
    w = 2*np.pi*105/RATE
    alpha = np.sin(w)/(2*10**(-3/20))
    b = np.array([.5, -1., .5])*(1+np.cos(w))
    a = [1+alpha, -2*np.cos(w), 1-alpha]
    return signal.lfilter(b, a, ir).astype('f')


def convolve(force, board, wet):
    size = fft.next_fast_len(force.shape[1]+board.shape[2]-1, real=True)
    f = fft.rfft(force[:5], size)
    dry = fft.irfft(np.einsum('ij,ikj->kj', f, fft.rfft(board, size)), size)[:, :force.shape[1]]
    dry[:, 128:] += force[5:, :-128]
    if wet is not None:
        reflected = signal.oaconvolve(dry[:, None, :], wet, axes=-1).sum(0)
        dry += .41*reflected[:, :dry.shape[1]]
    x = dry.T*(.00069*.8*3.7)
    return np.sign(x)*np.where(abs(x) <= .52, abs(x), .52+.46*np.tanh((abs(x)-.52)/.46))


def render(bank, controls, clips, ir):
    raw = node('render', bank, data=dict(params=controls, clips=[c[:2] for c in clips]))
    data = np.frombuffer(raw, '<f4')
    board = data[:163840].reshape(5, 2, -1)
    pos = board.size
    for _, length, dry in clips:
        force = data[pos:pos+7*length].reshape(7, length)
        pos += force.size
        yield convolve(force, board, None if dry else ir)
    assert pos == data.size


def features(x):
    # Approximate the gammatone magnitude responses on a short-time
    # Fourier grid. Avoid running 28 IIRs per ear for every trial.
    w = np.hanning(4096).astype('f')
    frames = np.lib.stride_tricks.sliding_window_view(x, len(w), axis=0)[::1102]
    z = fft.rfft(frames*w)[:, :, :680]
    power = (abs(z)**2).mean(1)
    freq = np.arange(power.shape[1])[:, None]*RATE/len(w)
    bw = 1.019*24.7*(1+.00437*CENTERS)
    filters = (1+((freq-CENTERS)/bw)**2)**-4
    band = power@filters.astype('f')
    energy = band.sum(1)
    # Remove overall gain with one constant per clip. Preserve dynamics.
    scale = np.mean(np.sqrt(energy))**2
    if not np.isfinite(scale) or scale <= 0:
        raise ValueError('Invalid rendering')
    level = 10*np.log10(energy/scale+1e-8)
    stereo = (z[:, 0]*z[:, 1].conj()).real.sum(1)/np.maximum(power.sum(1), 1e-10)
    return level, band/scale, stereo


def differences(a, b):
    level, p, stereo = a
    other, q, lr = b
    use = level > np.percentile(level, 95)-40
    floor = p.sum(1, keepdims=True)*1e-4+1e-7
    delta = 10*np.log10((q+floor)/(p+floor))
    weights = (p+floor)**.45
    weights /= weights.sum(1, keepdims=True)
    # Components include compressed auditory magnitudes, log band error,
    # dynamics, stereo agreement and changes over about 100 ms.
    changes = (delta[4:]-delta[:-4])*np.sqrt(weights[4:])
    residual = np.column_stack([delta*np.sqrt(weights), 12*((p+floor)**.15-(q+floor)**.15),
                                1.2*(level-other), 5*(stereo-lr)])
    return np.r_[residual[use].ravel(), .35*changes[use[4:] & use[:-4]].ravel()]/np.sqrt(use.sum())


def examples(items):
    dry = {row[0] for row in tracks() if row[5] == 'Dry room'}
    clips, refs = [], []
    for key, seconds in items:
        path = ROOT/'references'/('schubert' if key == 'schubert' else 'pairs/'+key)
        ref = 'pianoteq.mp3' if key == 'schubert' else 'pianoteq.wav'
        midi = 'performance.mid' if key == 'schubert' else 'merged.mid'
        clips.append((str(path/midi), seconds*RATE, key in dry))
        refs.append(features(decode(path/ref, seconds)[0]))
    return clips, refs


def objective(bank, ir, names, items):
    clips, refs = examples(items)
    def evaluate(x):
        results = render(bank, dict(zip(names, x)), clips, ir)
        error = [differences(a, features(y)) for a, y in zip(refs, results)]
        return np.concatenate(error)/np.sqrt(len(refs))
    return evaluate


def optimize(bank, out, jobs, rounds, start=None):
    if jobs < 1 or rounds < 1 or out.suffix != '.json' or bank == out.resolve():
        raise ValueError('Use positive jobs and rounds and a distinct JSON output')
    names = json.loads(node('names'))
    ir = room()
    fit = objective(bank, ir, names, TRAIN)
    validate = objective(bank, ir, names, VALIDATE)

    initial = np.zeros(len(names))
    if start:
        saved = json.loads(start.read_text())
        if set(saved) != set(names):
            raise ValueError('Starting parameters do not match the calibration schema')
        initial = np.array([saved[name] for name in names], float)

    def evaluate(x):
        # Bias toward modest controls, smooth across neighbouring registers.
        change = x-initial
        smooth = np.diff(change[:-5].reshape(-1, 5), axis=1)
        return np.r_[fit(x), .24*change, .19*smooth.ravel()]

    x = initial.copy()
    r = evaluate(x)
    print('Initial weighted loss', r@r, flush=True)
    with ThreadPoolExecutor(max_workers=jobs) as pool:
        for iteration in range(rounds):
            # Inward differences allow for quantised single precision poles.
            steps = np.where(x > 0, -.22, .22)
            trials = x+np.diag(steps)
            columns = []
            for j, y in enumerate(pool.map(evaluate, trials)):
                columns.append((y-r)/steps[j])
                print('.', end='', flush=True)
            jac = np.stack(columns, axis=1)
            delta = lsq_linear(jac, -r, bounds=(-1-x, 1-x), method='bvls').x
            proposals = [np.clip(x+s*delta, -1, 1) for s in (1., .65, .32)]
            ys = list(pool.map(evaluate, proposals))
            best = np.argmin([y@y for y in ys])
            if ys[best]@ys[best] >= r@r:
                print(' stopping, no improvement')
                break
            x, r = proposals[best], ys[best]
            print(' round', iteration+1, 'loss', r@r, flush=True)
        # Choose the strength on separate music. Always include the
        # initial piano as a fallback. CHECKS never enter selection.
        scales = [0., .35, .65, 1.]
        losses = [y@y for y in pool.map(validate, [initial+s*(x-initial) for s in scales])]
        scale = scales[np.argmin(losses)]
        print('Validation', dict(zip(scales, map(float, losses))), 'selected', scale)
        out.write_text(json.dumps(dict(zip(names, initial+scale*(x-initial))), indent=2)+'\n')


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('bank', type=Path, help='Raw, uncalibrated output of ./prepare')
    p.add_argument('output', type=Path, help='Candidate JSON file')
    p.add_argument('--start', type=Path, help='Initial calibration JSON, also the validation fallback')
    p.add_argument('--jobs', type=int, default=4)
    p.add_argument('--rounds', type=int, default=2)
    args = p.parse_args()
    optimize(args.bank.resolve(), args.output, args.jobs, args.rounds, args.start)
