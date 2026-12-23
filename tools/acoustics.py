"""Compare matched performances, with optional time series, residuals and ONNX embeddings."""
import argparse
import json
from pathlib import Path

import numpy as np
from scipy.io import wavfile
from scipy.optimize import least_squares

from auditory import auditory, CENTERS, embedding, load_yamnet, modulation, resample
from compare import db, decode, RATE, ROOT, tracks
from partials import expected, fit_stiffness, inspect_tone, partials, PITCH, read_notes, spectrum

CURVES = ['level', 'centroid', 'spread', 'flatness', 'flux', 'stereo', 'residual', 'roughness']
MOD = ['slow', 'beats', 'flutter', 'rapid']
# Exposed passages chosen by inspecting the MIDI. Use no polyphonic passages
# for high-resolution modal fits. Tuple format is (time, duration, MIDI key).
PROBES = {'964': [(14.09, 4.95, 38)],
          '118': [(.99, 1.05, 77), (2.09, 1.38, 81), (3.52, 1.73, 86)]}
START = {'964': 13.9, '118': .8, 'schubert': 29., '959': 63., '297': 47.}
CHECKS = {'217': 8, '288': 6, '307': 5, '308': 9, '551': 20, '638': 8, '676': 18, '682': 12}
ANCHORS = np.array([55, 95, 155, 240, 375, 600, 970, 1550, 2500, 4000, 6500])


def tone(x, start, duration, key):
    rows = inspect_tone(x, start, duration, PITCH[key])
    f = np.full(8, np.nan)
    for row in rows:
        f[row['n']-1] = row['modes'][0]['hz']
    return dict(start=start, key=key, stiffness=fit_stiffness(f), partials=rows)


def release_windows(notes, n):
    """Gaps after key/pedal release, in centiseconds. Group simultaneous lifts."""
    busy = np.zeros(n, bool)
    endings = {}
    for note in notes:
        i = round(note.damp*100)
        busy[round(note.start*100):i] = True
        endings.setdefault(i, []).append(note.key)
    for i, keys in sorted(endings.items()):
        if i >= 10 and i+20 < n and not busy[i:i+20].any():
            end = np.flatnonzero(busy[i:i+80])
            yield i, i+(int(end[0]) if len(end) else min(80, n-i)), keys


def release_bands(x, gaps):
    """50 ms Hann projections at the released chord's expected partial frequencies."""
    results = {}
    for i, end, keys in gaps:
        # Keep full 50 ms windows clear of the next attack. Use the last
        # 70 ms of the held chord to establish its own starting level.
        bands = [expected(k, 5) for k in keys if k < 90]
        if not bands:
            continue
        f = np.concatenate(bands)
        f = np.unique(np.round(f[f < 3200], 1))
        times = np.arange(i-7, end-2, 2)
        sample = np.arange(2205)-1102
        y = x[times[:, None]*441+sample]
        basis = np.hanning(2205)[:, None]*np.exp(2j*np.pi*sample[:, None]*f/RATE)
        amps = y.transpose(0, 2, 1).reshape(-1, 2205)@basis
        power = (abs(amps.reshape(len(times), 2, -1))**2).mean(1)
        results[i] = power
    return results


def ring_error(a, b):
    # Choose prominent bands using the reference alone. Compare the fall
    # since just before key-up, limiting long quiet tails to 35 dB of loss.
    errors = []
    for key, ref in a.items():
        base = ref[:3].mean(0)
        if base.max() < 1e-6:
            continue
        strong = base > base.max()*.01
        def curve(x):
            y = x[:, strong].sum(1)
            return np.maximum(-35, db(y[4:])-db(y[:3].mean()))
        errors.append(abs(curve(ref)-curve(b[key])).mean())
    return np.mean(errors) if errors else None


def analyse(x, notes, probes, clip, session):
    features, lines, audio = spectrum(x, notes, clip)
    low = resample(x)
    pattern, rough, bank = auditory(low)
    n = min(len(features), len(rough[::2]))
    curves = np.column_stack([features[:n], rough[::2][:n]])
    tones = [tone(x, *p) for p in probes]
    # Keep full time resolution for scoring. Decimate only for display.
    data = dict(curves=curves[::5].round(5).tolist(), tones=tones)
    return dict(curves=curves, lines=lines, pattern=pattern[::2], bank=bank[::2],
                ring=release_bands(x, release_windows(notes, n)),
                mod=modulation(bank), audio=audio, data=data,
                neural=embedding(low, session) if session else None)


def note_errors(a, b, notes, active, training):
    # Require a strong reference partial and a frequency-local rise at attack.
    # This limits contamination by previously sounding pitches. Penalise
    # missing partials at a common floor rather than dropping those matches.
    errors = {k: [] for k in ['attack', 'body', 'sustain', 'pitch']}
    for note in notes:
        i = round(note.start*100)
        if i+10 >= len(active) or not active[i+3:i+10].any():
            continue
        ref, sim = (partials(d['lines'], note, 6) for d in [a, b])
        n = min(len(ref), len(sim), round((note.damp-note.start)*100), 100)
        if n < 10:
            continue
        floor = a['curves'][i:i+10, 0].max()-38
        ra, rb = [np.maximum(np.nan_to_num(x[:n, :, 1], nan=floor), floor) for x in [ref, sim]]
        strong = ra[2:10].mean(0) > floor+8
        if i > 6:
            peaks = a['lines'][i-6]
            for j in np.flatnonzero(strong):
                f = np.nanmedian(ref[2:10, j, 0])
                strong[j] &= not np.any((abs(peaks[:, 0]-f) < max(6, .012*f))
                                        & (peaks[:, 1] > ra[2:10, j].mean()-8))
        if not strong.any():
            continue
        for j in np.flatnonzero(strong):
            early = np.mean(rb[2:10, j]-ra[2:10, j])
            body = np.mean(rb[13:30, j]-ra[13:30, j]) if n >= 25 else early
            training.append((note.key, note.velocity, min(j+1, 5), early, body))
        for k, lo, hi in [('attack', 2, 10), ('body', 12, 28), ('sustain', 32, 90)]:
            if n >= lo+5:
                # Average within a partial first, so long notes cannot dominate.
                errors[k].extend(abs(ra[lo:hi, strong]-rb[lo:hi, strong]).mean(0))
        cents = 1200*np.log2(ref[5:n, strong, 0]/sim[5:n, strong, 0])
        good = np.isfinite(cents).sum(0) >= 5
        if good.any():
            errors['pitch'].extend(np.nanmedian(abs(cents[:, good]), axis=0))
    return {k: np.mean(v) for k, v in errors.items() if v}


def compare(a, b, notes):
    n = min(len(a['curves']), len(b['curves']))
    x, y = a['curves'][:n], b['curves'][:n]
    active = x[:, 0] > np.percentile(x[:, 0], 95)-35
    delta = y[active]-x[active]
    score = dict(zip(CURVES, abs(delta).mean(0)))
    bias = dict(zip(CURVES, delta.mean(0)))
    ref, test = (d['pattern'][:n][active] for d in [a, b])
    score['auditory'] = 100*np.linalg.norm(ref-test)/max(np.linalg.norm(ref), 1e-9)
    # Exclude modulation and embedding windows dominated by silence.
    for k, size, step in [('mod', 200, 50), ('neural', 96, 48)]:
        if a[k] is None or n < size:
            continue
        mask = np.lib.stride_tricks.sliding_window_view(active, size)[::step].mean(1) > .5
        count = min(len(mask), len(a[k]), len(b[k]))
        if not mask[:count].any():
            continue
        r, s = (d[k][:count][mask[:count]] for d in [a, b])
        if k == 'mod':
            score.update(zip(MOD, abs(r-s).mean(0)))
            bias.update(zip(MOD, (s-r).mean(0)))
        else:
            score[k] = np.maximum(0, 1-(r*s).sum(1)).mean()
    training = []
    score.update(note_errors(a, b, notes, active, training))
    # Exposed damper events only. Avoid gaps where another note is
    # struck within 200 ms or another key remains held across the gap.
    release = np.zeros(n, bool)
    for i, end, _ in release_windows(notes, n):
        release[i:end] = True
    ring = ring_error(a['ring'], b['ring'])
    if ring is not None:
        score['ring'] = ring
    release &= x[:, 0] > np.percentile(x[:, 0], 95)-55
    if release.any():
        score['release'] = np.mean(abs(x[release, 0]-y[release, 0]))
    dynamics = []
    for lo, hi in [(1, 40), (40, 65), (65, 90), (90, 128)]:
        subset = [attack for _, v, _, attack, _ in training if lo <= v < hi]
        dynamics.append(dict(velocity=lo, count=len(subset),
                             bias=np.median(subset) if subset else None))
    # Signed differences for voicing. Sum band power over active frames,
    # with a fixed floor to suppress inaudible energy.
    power = [np.mean(d['bank'][:n][active]**2, axis=0) for d in [a, b]]
    floor = power[0].max()*1e-5
    bands = db(power[1]+floor)-db(power[0]+floor)
    return dict(errors=score, bias=bias, bands=bands.tolist(), dynamics=dynamics), training


def fit_partials(rows):
    """Regularised attack/body fit at major-third intervals across the keyboard."""
    anchors = np.arange(32, 93, 4)
    for j in range(1, 6):
        group = [row for row in rows if row[2] == j]
        if not group:
            continue
        key, _, _, attack, body = np.array(group).T
        target = .55*attack+.45*body
        def residual(g):
            return np.r_[np.interp(key, anchors, g)+target,
                         3*g, 2*np.diff(g), 1.55*np.diff(g, 2)]
        gains = least_squares(residual, np.zeros(len(anchors)), bounds=(-3, 3),
                              loss='soft_l1', f_scale=2).x
        print('Partial', j if j < 5 else '5+', gains.round(1))


def fit_gain(rows):
    """Smooth bounded broad-band correction, equal weight per performance."""
    freq = np.log2(CENTERS)
    def residual(g):
        predicted = np.interp(freq, np.log2(ANCHORS), g)
        # Integrated gain is arbitrary after loudness matching.
        r = np.asarray(rows)+predicted
        r -= r.mean(axis=1, keepdims=True)
        return np.r_[r.ravel()/np.sqrt(len(rows)), g*.8, np.diff(g, 2)*1.3]
    return least_squares(residual, np.zeros(len(ANCHORS)), bounds=(-2.5, 2.5),
                         loss='soft_l1', f_scale=1.).x


def report(options):
    session = load_yamnet(options.yamnet) if options.yamnet else None
    items = CHECKS.items() if options.checks else [(row[0], row[3]) for row in tracks()]
    results = {}
    labels = [Path(r).name for r in options.renders]
    fitting = {v: [] for v in labels}
    if len(set(labels)) != len(labels) or 'pianoteq' in labels:
        raise ValueError('Provide unique render names distinct from pianoteq')
    if options.out:
        options.out.mkdir(exist_ok=True, parents=True)
    for key, duration in items:
        if options.tracks and key not in options.tracks.split(','):
            continue
        seconds = min(options.seconds or duration, duration)
        if seconds < 2:
            raise ValueError('At least two seconds are required')
        folder = ROOT/'references'/('schubert' if key == 'schubert' else 'pairs/'+key)
        if options.checks:
            midi, ref = [options.checks/(key+ext) for ext in ['.mid', '.wav']]
        else:
            midi = folder/'performance.mid'
            ref = folder/('pianoteq.mp3' if key == 'schubert' else 'pianoteq.wav')
        notes = read_notes(midi, seconds)
        probes = [p for p in PROBES.get(key, []) if sum(p[:2]) <= seconds]
        start = min(START.get(key, 0), max(0, seconds-6))
        clip = (start, min(start+6, seconds)) if options.out else None
        row = results[key] = dict(seconds=seconds, clip=clip, signals={}, scores={})
        sounds = {}
        paths = {'pianoteq': ref}
        for label, name in zip(labels, options.renders):
            file = ('check-' if options.checks else '')+key+'.wav'
            paths[label] = Path(name)/file if Path(name).is_dir() else folder/(name+'.wav')
        for name, path in paths.items():
            x, _ = decode(path, seconds)
            data = analyse(x, notes, probes, clip, session)
            row['signals'][name] = data['data']
            sounds[name] = data['audio']
            if name == 'pianoteq':
                baseline = data
            else:
                row['scores'][name], training = compare(baseline, data, notes)
                if not options.checks:
                    fitting[name].extend(training)
        if options.out:
            scale = .85/max(1e-9, max(abs(sound).max() for sound in sounds.values()))
            for label, sound in sounds.items():
                wavfile.write(options.out/f'{key}-{label}.wav', RATE, (sound*scale*32767).astype('int16'))
        print(key, end=' ', flush=True)
    if not results:
        raise ValueError('No matching track IDs')
    print()
    if options.out:
        with (options.out/'summary.json').open('w') as f:
            json.dump(dict(metrics=CURVES, centers=CENTERS.tolist(), tracks=results), f,
                      default=float, allow_nan=False, separators=(',', ':'))
    print('Errors by render (equal weight per track with valid measurements)')
    print('Measure      '+' '.join(f'{v:>10}' for v in labels))
    for k in CURVES+MOD+['auditory', 'neural', 'attack', 'body', 'sustain', 'pitch', 'release', 'ring']:
        rows = [[r['scores'][v]['errors'].get(k) for v in labels] for r in results.values()]
        rows = [r for r in rows if None not in r]
        if rows:
            print(f'{k:12} '+' '.join(f'{x:10.5f}' for x in np.mean(rows, axis=0)))
    if not options.checks:
        print('Fitted correction (dB) at', ANCHORS, 'Hz')
        for name in labels:
            print(name, fit_gain([r['scores'][name]['bands'] for r in results.values()]).round(2))
            if options.fit:
                print('Fitted partial corrections (dB), MIDI 32 to 92 in steps of 4')
                fit_partials(fitting[name])


if __name__ == '__main__':
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('renders', nargs='*', default=['pianosim'], help='WAV stems or render directories')
    p.add_argument('--fit', action='store_true', help='Estimate partial gains by register')
    p.add_argument('--tracks', help='Comma-separated comparison IDs')
    p.add_argument('--seconds', type=int)
    p.add_argument('--yamnet', type=Path, help='Optional local waveform-input YAMNet ONNX model')
    p.add_argument('--out', type=Path, help='Write summary.json and short stereo residual clips')
    p.add_argument('--checks', type=Path, help='Separate PianoBench validation directory')
    report(p.parse_args())
