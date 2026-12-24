# 本機影片處理與資源

首頁連到三個靜態編輯器。瀏覽器使用 File、Blob URL、Canvas、Web Audio、WebCodecs 和 MediaRecorder 處理素材。網站沒有應用後端、登入或媒體上傳端點。所有相對路徑都從部署根目錄下的編輯器解析。

| 頁面與動作 | 處理入口 | 資料與依賴 |
| --- | --- | --- |
| [DualCut](../../public/dualcut/index.html) 一般匯出、Shorts 快剪 | `startExport` | 依合成時間軸定位影片、字幕和配樂，快剪只改變本次輸出 |
| [AutoCut](../../public/autocut/index.html) 分析與匯出 | `runAnalysisWorkflow`、`syncMediaForTime` | 在瀏覽器分析音軌、場景和節拍，依時間軸同步兩個播放器 |
| [PrivacyBlur](../../public/privacyblur/index.html) 掃描、預覽與匯出 | `scanWholeVideoFaces`、`getActiveRegions`、`paintMasks` | 人物軌道和手動畫框套用至預覽及獨立的匯出畫布 |

[時間軸](../../public/assets/timeline.js)處理快剪範圍、卡點重疊和素材時間換算。[錄製工具](../../public/assets/recording.js)負責 AutoCut 與 DualCut 的停止、取消、錯誤和清理。每次匯出只停止自己建立的畫布軌道，保留編輯器共用的音訊目的地。[媒體工具](../../public/assets/media.js)讀取含未標註片長的 WebM。

## DualCut 和 AutoCut 的輸出

[逐幀編碼](../../public/assets/frame-export.mjs)與匯入時的影像片長檢查共用同站的 [Mediabunny](../../public/assets/vendor/mediabunny.min.mjs)。匯出時間取自影格編號與影格率，解碼完成後才合成並寫入。每條音軌保留尚未混完的封包，以四分之一秒為單位混音。輸出先留在記憶體，完成封裝後才提供下載。

若無法使用 WebCodecs、音訊多於雙聲道或要替變速原聲保持音高，改用 MediaRecorder。這條路徑依賴裝置即時效能。詳細取捨見[流暢剪輯](../decisions/004-continuity.md)。

## PrivacyBlur 頁面載入

`initFaceDetector` 依序嘗試以下引擎。靜態資源由本站託管，GET 請求不帶使用者的影片或人臉資料，無需 API 金鑰。

| 觸發時機 | 相對資源 | 失敗時 |
| --- | --- | --- |
| 載入頁面 | `../assets/vendor/ort.wasm.min.js`、`yunet.onnx` 及 ONNX Runtime 選用的 WASM | 改載備用模型 |
| YuNet 不可用 | 同目錄的 `tf.min.js`、`blazeface.min.umd.js`、`model.json` 及權重 | 嘗試瀏覽器原生 FaceDetector |
| 引擎都無法使用 | 無額外請求 | 手動框選並關閉自動人臉模糊後匯出 |

第三方原始專案與授權見 [README](../../README.md#第三方資源)。Shorts 快剪僅在裝置上建立檔案，不會連線到 YouTube。
