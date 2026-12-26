# Contributing

1. `npm install`, then `npm run dev` and open the printed localhost address.
2. Physics goes in `src/physics` and must stay pure (no DOM) and tested in `tests/`. The interface in `src/ui` and `src/render` stays thin.
3. Every physical number needs a source in a comment and in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Explain any new physics in [docs/PHYSICS.md](docs/PHYSICS.md) and how it is checked in [docs/ACCURACY.md](docs/ACCURACY.md).
4. If you change the integrator, the REBOUND comparison in `tests/ias15.test.ts` must still pass. To regenerate its fixtures: `pip install rebound==5.2.5`, then `npm run reference:rebound`.
5. If you change a scene that a search or a construction produced (the gravity assist, the crash), rerun it (`npm run find:assist`) and update the numbers and the tests.
6. Before pushing, run `npm run check` (types, lint, formatting, unit tests with coverage thresholds) and `npm run test:e2e` (builds and runs the browser tests).
7. Write in plain words, in comments and in the interface.
