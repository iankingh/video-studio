# 本機影片處理與資源

首頁連到三個靜態編輯器。瀏覽器使用 File、Blob URL、Canvas、Web Audio、WebCodecs 和 MediaRecorder 處理素材。網站沒有應用後端、登入或媒體上傳端點。所有相對路徑都從部署根目錄下的編輯器解析。

| 頁面與動作 | 處理入口 | 資料與依賴 |
| --- | --- | --- |
| [PrivacyBlur](../../public/privacyblur/index.html) 掃描、預覽與匯出 | `scanWholeVideoFaces`、`getActiveRegions`、`paintMasks`、`exportProcessedVideo` | 人物軌道（含區間與拆分）、手動畫框、貼圖與人聲消音／嗶聲，優先使用逐幀編碼並保留 MediaRecorder 備援 |
| [DualCut](../../public/dualcut/index.html) 一般匯出、Shorts 快剪 | `startExport` | 依合成時間軸定位影片、字幕（含 SRT 讀寫與原地編輯）、專案 JSON 與配樂，快剪只改變本次輸出 |
| [AutoCut](../../public/autocut/index.html) 分析、Shorts 與單段匯出 | `runAnalysisWorkflow`、`startExport`、`exportSingleSegment` | 在瀏覽器分析音軌、場景和節拍，支援 59 秒 Shorts 快剪與單段鏡頭獨立輸出 |

[時間軸](../../public/assets/timeline.js)處理快剪範圍、卡點重疊和素材時間換算。[錄製工具](../../public/assets/recording.js)負責逐幀匯出載入與錄製生命週期。[共用工具](../../public/assets/studio-shared.js)提供同源 IndexedDB 跨工具影片接力、復原／重做歷史、站內深色確認彈窗、離頁防呆與 SRT 字幕解析／輸出。[媒體工具](../../public/assets/media.js)讀取含未標註片長的 WebM。

## 三款編輯器的逐幀輸出

[逐幀編碼](../../public/assets/frame-export.mjs)與匯入時的影像片長檢查共用同站的 [Mediabunny](../../public/assets/vendor/mediabunny.min.mjs)。匯出時間取自影格編號與影格率，解碼完成後才合成並寫入。每條音軌保留尚未混完的封包，以四分之一秒為單位混音並套用 PrivacyBlur 的消音／嗶聲遮蔽（`applyAudioMasks`）。輸出先留在記憶體，完成封裝後才提供下載或透過 IndexedDB 傳送至其他工具。

若無法使用 WebCodecs、音訊多於雙聲道或要替變速原聲保持音高，改用 MediaRecorder。這條路徑依賴裝置即時效能。詳細取捨見[流暢剪輯](../decisions/004-continuity.md)。

## PrivacyBlur 頁面載入

`initFaceDetector` 依序嘗試以下引擎。靜態資源由本站託管，GET 請求不帶使用者的影片或人臉資料，無需 API 金鑰。

| 觸發時機 | 相對資源 | 失敗時 |
| --- | --- | --- |
| 載入頁面 | `../assets/vendor/ort.wasm.min.js`、`yunet.onnx` 及 ONNX Runtime 選用的 WASM | 改載備用模型 |
| YuNet 不可用 | 同目錄的 `tf.min.js`、`blazeface.min.umd.js`、`model.json` 及權重 | 嘗試瀏覽器原生 FaceDetector |
| 引擎都無法使用 | 無額外請求 | 手動框選並關閉自動人臉模糊後匯出 |

第三方原始專案與授權見 [README](../../README.md#第三方資源)。Shorts 快剪僅在裝置上建立檔案，不會連線到 YouTube。
