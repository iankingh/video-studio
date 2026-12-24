# Video Studio 協作指南

## 入口

- [README](README.md) 說明三款工具、使用限制和本機啟動方式。
- [文件索引](docs/README.md) 收錄功能決策、瀏覽器資源和驗收紀錄。
- GitHub Pages 只發布 `public/`。讓 `tests/`、文件和測試輸出留在發布目錄之外。

## 編輯時

- 維持繁體中文介面。保留相對路徑，讓網站可部署在子目錄。影片、音訊、人物縮圖和剪輯資料都留在使用者裝置上。
- 在對應編輯器的 `index.html` 維護畫面、狀態和事件。在 `public/assets/` 共用時間換算、錄製和瀏覽器媒體工具。新增 Tailwind 類別後依 README 重新產生 CSS。
- 修改人臉遮蔽、轉場或播放速度時，同步檢查拖曳、播放和匯出。更新影響行為的決策及驗收案例。測試使用合成素材。

## 驗證

執行 `node --test tests/*.test.cjs` 和 `git diff --check`。涉及影片的變更再依[瀏覽器驗收](docs/verification/editors.md)跑一般及長片測試。確認錯誤與取消後能重試，並檢查輸出檔的內容。
