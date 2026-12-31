# Akuya Rebuilds

[中文](README.md) · [Download the offline sampler](https://github.com/SteinsGatee/akuya-rebuilds/raw/refs/heads/main/examples/try-it.zip) · [Build and test runs](https://github.com/SteinsGatee/akuya-rebuilds/actions/workflows/check.yml)

Twenty independent implementations, one for each entry in the [December 7 roundup](https://zhuanlan.zhihu.com/p/2113217036759455377). Each folder includes runnable code, a Chinese guide, examples and a test script. The original projects are credited in the [source index](README.md#20-项对照表).

[![Game remix workbench](projects/09-opengame/examples/studio.png)](projects/09-opengame)

Unzip the sampler and open an HTML file in Chrome. Five editors and 100 individual games run offline. Start with `games/channel.html` for [a 3D flight through four island routes](projects/09-opengame/examples/flight.mp4). The CAD workbench, flight mode and animation editor need WebGL 2. Browser video export needs a compatible encoder. The tracker refreshes only on request in the offline version.

[Feature comparison with pinned upstream revisions](docs/2026-12-31-原版功能对照/README.md) · [Hardware checks and remaining device work](docs/2026-12-31-原版功能对照/硬件验收.md) · [Test instructions](docs/2026-12-31-周榜重写/验证.md)

| Project | What to try |
| --- | --- |
| [01 Highlight cutter](projects/01-autoclip) | Find shots by text or reference image, trim a timeline, lay out two languages and schedule a [vertical cut](projects/01-autoclip/examples/portrait.mp4). |
| [02 UI Redline](projects/02-unslop) | Audit a section, preview CSS changes in Chrome and export a [recording of the fixes](projects/02-unslop/examples/story.mp4). |
| [03 Ferry](projects/03-rust-anything) | Compare integer functions from 12 source languages with Rust. Switch a typed Python module to Rust and back. Replay 24,851 real CPython and Go standard library calls against hand-written Rust ports. |
| [04 Pitboard](projects/04-portwatch-vi) | Compare 18 dated snapshots of community reports, follow a project, check the evidence and generate a static RSS feed. |
| [05 Cutplane](projects/05-forma) | Edit a part in WebAssembly and export STL, OBJ, GLB or 3MF. Use local solid modelling tools to build a [desk lamp](projects/05-forma/examples/lamplight.glb), export STEP or convert meshes. |
| [06 Pairdesk](projects/06-crossdesk) | Use an approved WebRTC or terminal session, group practice desktops, zoom the live view and transfer selected files with per-host consent. |
| [07 Forecast](projects/07-llm-asm) | Run dense Qwen2 and Qwen3 GGUF weights on the desktop or boot an x86-64 QEMU guest via Multiboot or UEFI. |
| [08 Screen Workshop](projects/08-stitch-skills) | Use 16 skills to plan a site, call Stitch MCP, test navigation, build React components and record a [walkthrough](projects/08-stitch-skills/examples/demo/route-tour.mp4). |
| [09 Lode Arcade](projects/09-opengame) | Remix 25 original game mechanics across 100 starting layouts. Edit a 3D flight route, merge changes, simulate play and export HTML or ZIP. |
| [10 NV Probe](projects/10-nvdriver) | Inspect Linux PCI devices and submit a subset of PTX through a CPU interpreter or Apple Metal. Includes a Linux buffer queue and a separate vendor CUDA test. |
| [11 Plugin Bench](projects/11-plugins) | Scaffold plugins, audit marketplace intake and round-trip the packages through ZIP archives. |
| [12 RouteCast](projects/12-reloc) | Plan and replay GPX tracks in a test app. Exercise the app on an iPhone simulator, or connect a local NMEA receiver. |
| [13 Pixel FX](projects/13-pixelfx) | Animate 244 pixel effects with 12 choreographed actions, attachment points and impact frames. Export spritesheets, GIF or MP4. |
| [14 Paperpipe](projects/14-tailcat) | Pair by invitation or QR code, exchange directories over WireGuard and negotiate a move from a DERP relay to direct UDP. |
| [15 Tab Cabinet](projects/15-ego-lite) | Interact with authorized pages, nested frames, tabs and downloads using isolated Chrome profiles, JavaScript or MCP. |
| [16 Darwin IPC](projects/16-xnulinux) | Exercise selected Darwin calls, Mach ports, shared memory, isolated files and polling in a Linux module. |
| [17 Window Seat](projects/17-wsm) | Run a compiled ARM64 [notes app](projects/17-wsm/examples/DeskNote.m) with a subset of AppKit. An SSH bridge also supports a window on a consenting Mac host. |
| [18 Relay Desk](projects/18-treg) | Discover MCP and OpenAPI tools and route calls with individual permissions, prices, team budgets and audit records. Install team skills and run approved local commands. |
| [19 Pocket Infer](projects/19-deepinfer) | Serve R1 distillation weights on CPU or Apple GPU. Run the full V4.1 image encoder. Exercise joint image and text processing, sparse attention, expert routing and draft verification on small fixtures. |
| [20 Lantern Stories](projects/20-claude-animated-shorts) | Edit shots, characters, camera paths, narration and effects. [Watch the 56-second example](projects/20-claude-animated-shorts/examples/spring.mp4). |

## Run a single project

```sh
git clone --filter=blob:none --sparse https://github.com/SteinsGatee/akuya-rebuilds.git
cd akuya-rebuilds
git sparse-checkout set projects/13-pixelfx
cd projects/13-pixelfx
npm ci
npm run dev
```

Follow the selected project's prerequisites, then run `sh test.sh` in its directory. The Apple GPU tests compared 1,172 numeric outputs from two PTX kernels. The R1 1.5B comparison matched Transformers' greedy choice in 64 of 64 positions. The full 32-layer V4.1 vision tower ran on two images. Tests of the 510 GB multimodal model cover file headers, sampled weights and reduced-scale joint execution. The NVIDIA hardware driver, complete operating system and industrial-scale inference stacks need further implementation and testing. Third-party components and kernel files retain their respective licenses.
