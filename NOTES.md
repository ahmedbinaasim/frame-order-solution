# Notes

## Approach

1. Decode PNGs with a small dependency-free decoder (`png.js`: all colour types, bit depths, Adam7).
2. Box-downsample each frame to at most 40x40 RGB and compute all pairwise L2 distances.
3. Adjacent frames of a video are near-identical, so the original order is a shortest Hamiltonian
   path through that distance graph. I solve it as a TSP: nearest-neighbour starts, then 2-opt +
   Or-opt, then double-bridge perturbation within a short time budget. A zero-cost dummy node
   turns the closed tour into an open path.
4. Pick the direction (see below).

Any decode failure falls back to name order rather than crashing.

## Results

- `examples/digits`: correct (1..5).
- Synthetic 200-frame and 1500-frame videos (moving blob, noise, slow brightness ramp): 199/199 and
  1490/1499 adjacent pairs correct. The 1500-frame run takes ~10 s.
- Docker image builds and runs with `--network none`; output on the example and a 200-frame synthetic video matches the host run.
- Not tested on real videos (none in the repo).

## Where it still goes wrong

- **Direction is a guess.** Similarity can't tell forwards from backwards. I orient the path so mean
  brightness rises over the clip. That fits the example (and fade-ins) but is close to a coin flip
  on arbitrary footage. A better cue (e.g. learned motion/physics priors) would be the main thing
  to add.
- Scene cuts, loops and static stretches: identical or looping frames make the order ambiguous, and
  a cut can make the path jump and come back.
- Fast motion: if consecutive frames differ more than non-neighbours do, the nearest-neighbour
  assumption breaks.
- Downsampling to 40x40 can lose small moving details; very large videos (several thousand
  frames) will be slow because 2-opt/Or-opt are O(N^2) per sweep.
