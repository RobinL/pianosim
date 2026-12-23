ZIG ?= uv run --no-project --with ziglang==0.14.1 python -m ziglang
all: strings.wasm grand.bin
strings.wasm: strings.c
	$(ZIG) cc -target wasm32-freestanding -nostdlib -msimd128 -O3 -ffast-math -Wl,--no-entry -Wl,--export=data -Wl,--export=init -Wl,--export=output -Wl,--export=energy -Wl,--export=sustain -Wl,--export=sostenuto -Wl,--export=note -Wl,--export=render -o $@ $<
prepare: tools/prepare.cpp vendor/piano.hpp
	$(CXX) -O3 -std=c++17 $< -o prepare
grand.bin: prepare tools/calibration.json tools/calibrate.mjs core.js
	./prepare | node tools/calibrate.mjs tools/calibration.json > $@.tmp && mv $@.tmp $@
