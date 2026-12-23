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
