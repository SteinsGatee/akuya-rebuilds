# Akuya Rebuilds

[中文](README.md) · [Download the offline sampler](https://github.com/SteinsGatee/akuya-rebuilds/raw/refs/heads/main/examples/try-it.zip) · [Build and test runs](https://github.com/SteinsGatee/akuya-rebuilds/actions/workflows/check.yml)

Twenty independent implementations, one for each entry in the [December 7 roundup](https://zhuanlan.zhihu.com/p/2113217036759455377). Each folder includes runnable code, a Chinese guide, examples and a test script. The original projects are credited in the [source index](README.md#20-项对照表).

[![Game remix workbench](projects/09-opengame/examples/studio.png)](projects/09-opengame)

Unzip the sampler and open an HTML file in a recent version of Chrome. It includes four web apps and eight standalone games. The 3D editor requires WebGL 2. MP4 export depends on H.264 support in the browser. The tracker uses a dated snapshot until you ask for a refresh.

| Project | What to try |
| --- | --- |
| [01 Highlight cutter](projects/01-autoclip) | Pick non-overlapping shots using motion, audio and captions. [Watch the cut](projects/01-autoclip/examples/reel.mp4). |
| [02 UI Redline](projects/02-unslop) | Audit a page in Chrome, preview generated CSS and compare before/after screenshots. |
| [03 Ferry](projects/03-rust-anything) | Translate integer functions from Python, JavaScript, TypeScript, Go or C to Rust and replay test cases. |
| [04 Pitboard](projects/04-portwatch-vi) | Compare community-reported milestones, GPU coverage and dates for GTA VI PC port research. |
| [05 Cutplane](projects/05-forma) | Describe layered solids in JSON. Render and check the mesh, or [inspect an STL](projects/05-forma/examples/hub.stl). |
| [06 Pairdesk](projects/06-crossdesk) | View a shared display or control it with the host's consent. Try a private practice desktop first. |
| [07 Forecast](projects/07-llm-asm) | Run a 3,072-parameter decoder in x86-64 assembly on Linux, or boot it under QEMU and type a prompt. |
| [08 Screen Workshop](projects/08-stitch-skills) | Prepare a design brief, call a Stitch MCP service and compare screen exports. |
| [09 Lode Arcade](projects/09-opengame) | Remix eight original games, merge design changes from multiple agents and export a standalone HTML game. |
| [10 NV Probe](projects/10-nvdriver) | Inspect GPU bindings and compare Linux PCI device snapshots using a read-only probe. |
| [11 Plugin Bench](projects/11-plugins) | Scaffold and validate editor plugins. Run a sample API contract checker. |
| [12 RouteCast](projects/12-reloc) | Replay GPX tracks through a Swift library, simulator or local NMEA receiver. |
| [13 Pixel FX](projects/13-pixelfx) | Browse, recolor and export 244 original pixel effects as transparent spritesheets. |
| [14 Paperpipe](projects/14-tailcat) | Send a stream between pinned peers over WireGuard with a direct UDP path or a DERP relay. |
| [15 Tab Cabinet](projects/15-ego-lite) | Use isolated, persistent Chrome profiles for explicitly allowed sites through a CLI or MCP. |
| [16 Darwin IPC](projects/16-xnulinux) | Run a small subset of Darwin calls and Mach port operations in a Linux module or user-space client. |
| [17 Window Seat](projects/17-wsm) | Load small ARM64 Mach-O programs and app bundles through a Windows-compatible runtime. |
| [18 Relay Desk](projects/18-treg) | Share tool permissions, metering and daily limits between REST and MCP clients. |
| [19 Pocket Infer](projects/19-deepinfer) | Batch CPU inference with a compressed latent cache. Compare outputs with the included tiny model. |
| [20 Lantern Stories](projects/20-claude-animated-shorts) | Edit a six-shot 3D story and render a vertical film. [Watch the example](projects/20-claude-animated-shorts/examples/lighthouse.mp4). |

## Run a single project

```sh
git clone --filter=blob:none --sparse https://github.com/SteinsGatee/akuya-rebuilds.git
cd akuya-rebuilds
git sparse-checkout set projects/13-pixelfx
cd projects/13-pixelfx
npm ci
npm run dev
```

Install the prerequisites listed in the selected folder, then run `sh test.sh` from there. The [verification notes](docs/2026-12-31-周榜重写/验证.md) separate tested tasks from platform-specific and external-service requirements. Hardware, OS and inference projects implement focused subsets. Third-party components and kernel files retain their respective licenses.
