"""Measure dry attack consistency after the board. Run with numpy and scipy.

Use --legacy to compare a saved first-generation bank, which lacks the
sympathetic tuning preamble. The scan excludes live bridge coupling, pedal, action return, room,
limiter and volume, so its level differences apply to the direct strings.
"""
import argparse
import numpy as np
from scipy.signal import fftconvolve


def scan(path, legacy=False):
    data = np.fromfile(path, '<f4')
    unified = data[163840] == 4 and not legacy
    coupled = data[163840] in (3, 4) and not legacy
    split = coupled or (data[163840] == 2 and not legacy)
    outputs = 5 if split else 4
    boards = data[:outputs*32768].reshape(outputs, 2, -1)
    pos = boards.size + int(split) + (0 if legacy else (192*8 if unified else 48*3)+88*4*2 if coupled else 88*8*3)
    samples = np.arange(9600)
    for key in range(88):
        if coupled:
            pos += 4 if unified else 2
        count = int(data[pos])
        assert 0 < count <= 160, "Check bank format and --legacy"
        pos += 1
        lateral = int(data[pos]) if split else 0
        pos += int(split)
        size = (4 if coupled else 3 if split else 2)*count
        mode = data[pos:pos+size].reshape(count, -1)
        poles = mode[:, 0].astype(float) + 1j*mode[:, 1]
        pos += size
        stride = 2*count+1104+(256 if split else 0)
        strikes = data[pos:pos+13*stride].reshape(13, -1)
        pos += strikes.size
        impulse = strikes[:, :count*2:2] + 1j*strikes[:, 1:count*2:2]
        waves = np.exp(np.log(poles)[:, None]*samples)
        force = (impulse @ waves).real
        force[:, :1102] += strikes[:, 2*count:2*count+1102]

        x = key*3/87
        r = min(2, int(x))
        board = (1-x+r)*boards[r] + (x-r)*boards[r+1]
        audio = fftconvolve(board[None, :, :], force[:, None, :], axes=-1)[:, :, :len(samples)]
        if split:
            side = (impulse[:, :lateral] @ waves[:lateral]).real
            side[:, :256] += strikes[:, -258:-2]
            audio += fftconvolve(boards[4:5], side[:, None, :], axes=-1)[:, :, :len(samples)]
        stereo = np.mean(audio**2, axis=(1, 2))
        mono = np.mean(audio.mean(axis=1)**2, axis=1)
        left, right = np.mean(audio**2, axis=2).T
        yield 10*np.log10(stereo), 10*np.log10(mono/stereo), 10*np.log10(left/right)
    assert pos == len(data)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bank', nargs='?', default='grand.bin')
    parser.add_argument('--legacy', action='store_true')
    args = parser.parse_args()
    levels, fold, balance = np.array(list(scan(args.bank, args.legacy))).transpose(1, 0, 2)
    jumps = np.abs(np.diff(levels[:, 7]))
    print(f'Velocity 8/13, absolute adjacent level change in dB, mean {jumps.mean():.2f}, max {jumps.max():.2f}')
    print('MIDI keys losing over 5 dB when summed to mono', np.flatnonzero(fold[:, 7] < -5)+21)
    median, upper = np.percentile(np.abs(balance[:, 7]), [50, 95])
    print(f'Absolute L/R difference at 8/13, median {median:.2f} dB, 95th percentile {upper:.2f} dB')
    print('Smallest level increase across the 13 prepared velocities', round(np.diff(levels).min(), 2), 'dB')
