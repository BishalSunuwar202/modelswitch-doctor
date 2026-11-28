#!/usr/bin/env node
// Entry point for `npx github:BishalSunuwar202/modelswitch-doctor <command> ...`.
// The Doctor is TypeScript; tsx compiles it on load, so installing from GitHub needs no build step.
import { register } from "tsx/esm/api";

register();
await import("../src/doctor/cli.ts");
