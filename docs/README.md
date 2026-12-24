# Video Studio 文件

本目錄僅存放專案的 Markdown 文件。網站靜態檔案位於 [`../public/`](../public/)。

## 目錄結構

```text
.
├── .github/workflows/pages.yml   # GitHub Pages 自動部署工作流程
├── docs/                         # 專案 Markdown 文件
├── public/                       # 網站靜態檔案（GitHub Pages 部署根目錄）
│   ├── index.html                # 首頁
│   ├── dualcut/index.html        # DualCut Pro Studio 剪輯與合併編輯器
│   ├── privacyblur/index.html    # PrivacyBlur Studio 人臉與螢幕遮蔽編輯器
│   ├── autocut/index.html        # AutoCut Studio 智慧自動剪片工作站
│   └── assets/                   # 樣式、共用腳本、SVG 與本機模型資源
├── tests/                        # Node 測試與 Chromium 成品驗收
├── AGENTS.md                     # AI 協作入口與驗證方式
├── README.md
└── tailwind.config.cjs
```

## 本機開發

```sh
python3 -m http.server 8000 --directory public --bind 127.0.0.1
```

若在 `public/dualcut/index.html`、`public/privacyblur/index.html` 或 `public/autocut/index.html` 中新增 Tailwind CSS 類別，請重新編譯樣式表：

```sh
npx --yes tailwindcss@3.4.17 -o public/assets/tailwind.css --minify
```

## GitHub Pages 部署設定

專案使用 [`.github/workflows/pages.yml`](../.github/workflows/pages.yml) 從 `public/` 目錄部署至 GitHub Pages。

若專案原本採用 `main` 分支 `/docs` 的傳統部署模式，請至 GitHub 儲存庫的 **Settings → Pages → Build and deployment → Source**，將來源切換為 **GitHub Actions**，之後每次推送到 `main` 分支就會自動發布。

## 協作與驗收

- [協作指南](../AGENTS.md) 說明開發慣例與檢查指令。
- [本機影片處理與資源](architecture/media.md) 對照頁面操作、程式入口和人臉模型載入順序。
- [Shorts 快剪](decisions/001-shorts.md)、[人臉遮蔽優先順序](decisions/002-privacy.md)、[音樂對拍](decisions/003-beats.md)和[流暢剪輯](decisions/004-continuity.md)記錄決策理由及重審條件。
- [編輯器驗收](verification/editors.md) 包含本機重跑方式、輸出檔驗證與限制。

部署後若需回復，可在版本控制中還原有問題的變更，通過驗收後將修正合併到 main，由同一工作流程重新部署。
