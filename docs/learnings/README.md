# Learnings

General things learned while building the map, one file per area. Read the area's file before working there.

- [viewer-overlays.md](viewer-overlays.md) – drawing things on top of the map (cars, lights, names), snapshots, tests.
- [map-data.md](map-data.md) – getting OpenStreetMap data from the cloud container.
- [tile-drawing.md](tile-drawing.md) – the GPU drawing step: public bucket, run logs, ai-toolkit off Vast, Colab environment.
- [tests-and-checks.md](tests-and-checks.md) – how the tests are split across machines, what makes checks slow or stall, tests that cannot fail.
- [speed.md](speed.md) – measuring speed without a graphics chip, what made the map faster and what did not, tests with timers.
