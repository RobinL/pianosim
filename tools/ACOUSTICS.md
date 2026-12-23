# Measuring the instrument

Use the [listening comparison](http://127.0.0.1:8066/compare.html#297) to audition matched performances. The [bass D](http://127.0.0.1:8066/compare.html?measure=tone-0-1#964) and [treble A](http://127.0.0.1:8066/compare.html?measure=tone-1-1#118) links open individual partials. The graph follows playback. Click it to seek, then use A, B and C to change sources while the passage plays.

Everything below runs offline. The instrument needs only its synthetic bank and WebAssembly module. Neither the recordings, their residuals nor the optional neural model belong in a public build.

## Reproduce a comparison

Start with the [local file layout](../README.md#schubert-sonata) and 44.1 kHz stereo renders. The scoring tools require Node, ffmpeg with ebur128, Python, NumPy, SciPy and mido. The synthetic checks need no recordings.

```sh
uv run --with numpy --with scipy --with mido python tools/test-acoustics.py
uv run --with numpy --with scipy --with mido python tools/acoustics.py previous pianosim --out references/analysis --fit
```

The output directory holds a summary and six-second excerpts of each stereo residual with a common peak gain per comparison. Use the exact names `previous` and `pianosim` for the player. Refresh the page after replacing the report. The data includes full-precision per-performance scores, signed biases, levels by velocity and band, 50 ms samples of the time curves, and 20 ms samples of each exposed partial. The scores use the original analysis resolution.

For quick iterations pass `--tracks 118,964 --seconds 20` and a different output directory. Render arguments also accept directories containing `<id>.wav`. For a separate check, use `--checks /path/to/pairs` with two render directories. The pair directory should contain `<id>.mid` and `<id>.wav` for the IDs in `CHECKS`. For both versions render the corresponding MIDI at room 0.41 and tone 0.5 for the listed durations. Use filenames `check-<id>.wav` in each render directory. Parameter fitting is disabled for this check.

### Optional neural comparison

The run reported in the README also used the [waveform-input YAMNet ONNX export](https://huggingface.co/audiomagic/yamnet-onnx/blob/main/README.md). Supply a local file explicitly. The script never downloads it. To reproduce the exact version on macOS, run the following from the repository root.

```sh
curl -fL https://huggingface.co/audiomagic/yamnet-onnx/resolve/f25b741c2f0bdc6d7e6db24b5fddda23347dbafd/yamnet.onnx -o /tmp/yamnet.onnx
echo 'd3835ffbbd4a1bb3e777f0ca217b5007907f5171dd5d17c4236b95b2af8f908e  /tmp/yamnet.onnx' | shasum -a 256 -c -
uv run --with numpy --with scipy --with mido --with onnxruntime python tools/acoustics.py previous pianosim --out references/analysis --yamnet /tmp/yamnet.onnx
```

The input is 16 kHz mono. Compare corresponding 1,024-dimensional embeddings by cosine distance and omit incomplete or predominantly silent windows. A general sound classifier may ignore subtle piano differences and is sensitive to room colour. Use it as a cross-check only.

## How the measurements work

- **Alignment and level.** Use the same MIDI and nominal time origin for every render. Each excerpt is scaled once to −23 LUFS. There is no time warping, phase alignment or per-note loudness adjustment. Room, stereo placement, transcription errors and source encoding can all affect the result.
- **Time curves.** A 4,096-sample Hann window moves in 10 ms steps. Power in the two ears is averaged after the transform. For 32 Hz to 10 kHz the analysis tracks level, centroid, spread, geometric-to-arithmetic mean power ratio, change in normalised magnitude and signed stereo similarity. Active frames are within 35 dB of the reference's 95th percentile. Short-term errors and the original whole-excerpt stereo score answer different questions.
- **Pitched components.** MIDI suggests frequency neighbourhoods. Peaks are interpolated in log power. A local complex least-squares fit subtracts their Hann shapes from each ear, followed by overlap-add. Residual energy includes unresolved strings, attacks, room and fitting error. Sympathetic strings can share a frequency with struck strings. The residual cannot isolate them. See the [controlled bridge tests](test-bridge.mjs) for that question.
- **Touch and sustain.** For the first six partials of a note, require a strong new peak in the reference and reject already-prominent frequencies. Compare levels at 20–100, 120–280 and 320–900 ms while the note is held, subject to CC64 at 64. Missing simulated lines count at a shared floor 38 dB below the reference attack. The frequency score takes the median absolute cents difference where there are at least five jointly detected frames per partial. An octave or overlapping line can still confuse attribution. The touch table gives median signed attack differences by velocity, with counts of qualifying partials.
- **Exposed notes.** On hand-selected passages only, demodulate narrow bands, low-pass and decimate to 100 Hz. Joint stereo ESPRIT estimates up to four damped sinusoids per partial. Fit the stiffness coefficient B from squared frequencies divided by squared partial number, using a robust pairwise slope with at least four lines. See [Rigaud and colleagues on inharmonicity estimation](https://www.institut-langevin.espci.fr/IMG/pdf/2013_a_parametric_model_and_estimation_techniques_for_the_inharmonicity_and_tuning_of_the_piano.pdf). Two strong enough modes must span 1.5 beat cycles before a beat rate is shown. A missing estimate does not imply zero beating. Early loss uses 80–550 ms and late loss starts at 550 ms, up to the usable signal limit. Negative loss means a rising envelope. Ripple is the standard deviation of the dB envelope around a continuous two-slope fit. Reflections and preceding notes can affect all these estimates.
- **Releases.** Find gaps of at least 200 ms with no held or pedalled notes, up to 800 ms. The level error includes background sound down to 55 dB below the reference's 95th percentile. For pitched decay, project 50 ms windows onto the first five expected partials of the released keys below MIDI 90. Keep components within 20 dB of the strongest one before release. Compare the fall in combined power relative to each recording's own pre-release level, capped at 35 dB. Count each eligible gap equally. The MIDI gap model ignores continuous half-pedal travel and sostenuto.
- **Auditory pattern.** Twenty-eight fourth-order complex gammatone filters span 50 Hz to 6.8 kHz on an ERB-rate scale. Pool power over both ears at 5 ms intervals, compress amplitudes with a 0.3 exponent and apply a 50 ms persistence approximation. Report the Frobenius norm of the difference as a percentage of the reference norm over active frames. The approximation has no listening-level calibration.
- **Modulation.** Analyse within-band amplitude variation over overlapping two-second windows. Combine power across channels before measuring four modulation bands. The separate roughness proxy tracks relative fluctuations from 25 to 80 Hz. These measures include musical rhythm and transients as well as string beating.

## Using a result to change the piano

The fit estimates a smooth bounded correction to average auditory band power. The optional partial fit estimates five gain curves at four-semitone intervals. A robust loss limits outliers. Penalties on gain and differences between neighbouring values discourage extreme or jagged changes. These suggestions are manual inputs to the bank builder, which applies less than the full correction. They never modify a running piano or adjust processing for a specific piece.

Always render again after a change. Partial amplitudes interact through hammer contact, string coupling, voicing normalisation and radiation. Check the envelope, late decay, quieter voices in chords, rapid articulation and held-out performances alongside the aggregate scores. Lower numbers mean closer agreement on a specific measurement. A preference for one instrument still requires listening.

## Joint parameter optimisation

The second stage fits one instrument across several performances. It can be reproduced offline with the same local reference files as above. A normal `make` uses the saved [calibration](calibration.json) and needs no recordings or Python scientific packages.

```sh
make prepare strings.wasm
work=$(mktemp -d)
./prepare > "$work/raw.bin"
node tools/test-calibration.mjs "$work/raw.bin"
OPENBLAS_NUM_THREADS=1 VECLIB_MAXIMUM_THREADS=1 uv run --with numpy --with scipy python tools/optimize.py "$work/raw.bin" "$work/candidate.json" --start tools/initial-calibration.json --jobs 5 --rounds 2
node tools/calibrate.mjs "$work/candidate.json" < "$work/raw.bin" > "$work/candidate.bin"
```

Start from the output of `./prepare` every time. Using the shipped `grand.bin` as input would apply a second correction on top of the first. To adopt a candidate after checking it, replace `tools/calibration.json` with that JSON and rebuild with `make grand.bin`. The calibration script rejects missing, extra, non-finite and out-of-range controls. A zero vector exactly preserves the input bank.

### What changes

[calibrate.mjs](calibrate.mjs) applies 45 bounded controls to the prepared model. Eight curves interpolate linearly between MIDI keys 36, 51, 63, 74 and 86, holding constant beyond the end points. Each parameter ranges from −1 to 1. The ranges below describe the maximum changes before validation scales the solution.

| Control | Effect |
|---|---|
| Level | ±2 dB per register |
| Touch | Up to 4 dB change in the slope from velocity zero to maximum, pivoting at half velocity |
| Fundamental, overtone and lateral loss | Three independent exponential decay rates, each scaled by 2 raised to ±0.65 |
| Felt | Damper drag scaled by 2 raised to ±0.45 |
| Bridge | ±3 dB on string coupling coefficients |
| Lateral coupling | ±3 dB on lateral string coupling per register |
| Two global coupling controls | ±4 dB on upper partials and ±5 dB on duplex segments |
| Three other global parameters | ±3 dB on the lateral board response and plate coupling, ±2 dB on the microphone side signal |

Loss changes preserve modal frequency. The fundamental group includes low modes below 1.5 times nominal pitch. The lateral group takes precedence. Stage coefficients change after the hammer solve, so pruning, the short contact correction and interpolation energy estimates remain those of the initial preparation, apart from their shared strike gain. The test suite checks free decay, reciprocal loading, silent keys and velocity consistency on the resulting bank.

### Search and evaluation

[search-render.mjs](search-render.mjs) instantiates a fresh copy of the browser's WebAssembly core per excerpt. It uses the same MIDI reader, block boundaries, board responses and room impulse generator. [optimize.py](optimize.py) performs FFT convolution, room send and limiting offline. Numerical differences from Web Audio are expected. The final scores in the README use actual browser renders.

The objective compares 28 approximate auditory bands in 93 ms windows spaced about 25 ms apart. It combines compressed magnitudes, weighted log band levels, overall dynamics, signed stereo similarity and changes across roughly 100 ms. Each clip is normalised once and given equal weight. Small penalties discourage large changes from the starting calibration and abrupt differences in those changes between registers. Omit `--start` to begin at zero. This is a search surrogate. Use the full acoustic analysis above to check individual partials and releases.

Each round renders 45 one-parameter perturbations to estimate a Jacobian, solves a bounded linear least-squares problem for a joint step, and renders three step sizes. Only a lower measured loss is accepted. With two complete rounds the search evaluates 97 parameter settings including the initial bank. It then compares zero, 35%, 65% and 100% of the fitted change on separate music. Zero is the fallback if no candidate improves the validation score.

- Fitting uses the opening 13 s of Scarlatti and Gretchen, 12 s of the Schubert sonata, 20 s of Melody and bass and 10 s of Chord releases.
- Validation uses the first 20 s of Beethoven, 19 s of Flowing accompaniment and 10 s of High register runs.
- The eight separate PianoBench clips in `CHECKS` take no part in either step.

On the 192-mode board with extended sympathetic coupling, the search started with [the previous tuning](initial-calibration.json) and seven new controls at zero. The regularised fitting loss fell from 35.592 to 34.521 and then 34.362. Validation losses were 33.646, 33.385, 33.214 and 33.070 in order of increasing strength. The bank uses the full change. These losses are weighted sums in arbitrary units. See the README for independent checks of how the combined model and calibration changes affect the browser output.
