# Working on the human factory

Use strict TypeScript for model construction, inspection, the browser studio and the CLI. The current milestone and the proposed full rig are described in [DESIGN.md](DESIGN.md). Commands, module ownership and comparison views are in [README.md](README.md), and the MPFB/Puppet Studio testing reference is in [docs/agent-integration.md](docs/agent-integration.md).

Put a new measurement in the anatomical plan, a new surface in its part builder, and a repeatable diagnostic in the headless core. The browser and CLI should call the same implementation. Include the affected body part and units in diagnostic output.

For a deformation change, exercise the public API under a pose that exposes the joint. Compare the affected silhouette in the studio and use `pnpm validate` for the numerical measurements. Add a focused regression in `test/` when an existing check misses the defect.
