## Agent skills

### Issue tracker

Issues 存放在 GitHub Issues（Tchaikovsky66/stc_robot），通过 `gh` CLI 操作。See `docs/agents/issue-tracker.md`.

### Triage labels

使用默认的五个 triage labels（needs-triage、needs-info、ready-for-agent、ready-for-human、wontfix）。See `docs/agents/triage-labels.md`.

### Domain docs

Single-context：repo 根目录一个 `GLOSSARY.md` + `docs/adr/`。See `docs/agents/domain.md`.

## Project docs

- 固件 IO、握手极性、自动循环步骤、迪文屏帧格式：见 `docs/firmware/`。改固件或模拟器之前先读。
- 模拟器（硬件在环网页模拟器）：`simulator/`，入口 `simulator/README.md`。
