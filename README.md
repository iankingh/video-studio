# Video Studio

[開啟影片工作室](https://iankingh.github.io/video-studio/)

三款繁體中文影片工具都在瀏覽器中運作。選取的影片和音訊只在裝置上處理，不會傳送到伺服器。網站從同一個來源載入程式、圖示及人臉偵測模型。

| 工具 | 功能 |
| --- | --- |
| [PrivacyBlur Studio](https://iankingh.github.io/video-studio/privacyblur/) | 掃描人臉、調整人物軌道，或以手動框選和關鍵影格遮蔽敏感資訊 |
| [DualCut Pro Studio](https://iankingh.github.io/video-studio/dualcut/) | 剪輯多個片段、交換順序、加入轉場、字幕與配樂，合併下載 |
| [AutoCut Studio](https://iankingh.github.io/video-studio/autocut/) | 自動去靜音停頓、抓精彩高光、場景鏡頭分割、音樂卡點自動剪輯並匯出 |

## Shorts 快剪

在 DualCut 或 AutoCut 匯入影片，選擇「從片頭匯出」或「從目前位置匯出」。兩者都沿用剪輯後的時間軸、字幕和倍速。最長 59 秒，不足時只取到片尾。橫式畫布在這次快剪時轉成直式，完成後恢復原設定。

勾選「靜音（含配樂）」會移除整條音軌，包括歡呼聲和對話。若想保留現場聲，已上傳的影片可先嘗試 [YouTube 工作室的清除歌曲功能](https://support.google.com/youtube/answer/2902117?hl=zh-Hant)。剪短影片不能保證免除著作權聲明，請依 [YouTube Shorts 音樂規則](https://support.google.com/youtube/answer/15424877?hl=zh-Hant)選曲。

## 使用方式

1. 先用內建範例試玩，或匯入裝置上的影片。建議使用桌面版 Chrome 或 Edge。
2. 需要串接多項處理時，可在任一工具匯出完成後直接點擊「送進 PrivacyBlur / DualCut / AutoCut」，透過瀏覽器本機 IndexedDB 一鍵交接影片檔案，無需下載再重傳。三款工具皆支援 `Ctrl+Z` / `Ctrl+Y` 復原重做與離頁提醒。
3. 在 PrivacyBlur 啟用自動人臉模糊時，請先掃描全片並確認人物軌道，可依需求設定生效時間區間、在播放頭拆分軌道、套用 Emoji／自訂 PNG 貼圖，或在唸到個資處加入人聲消音／嗶聲（Bleep）。若只需手動框選，可關閉自動模糊。
4. 三款工具皆會優先逐幀匯出 MP4 或 WebM（WebCodecs / Mediabunny）。有聲多段剪輯缺少 AAC 編碼時會優先嘗試逐幀輸出 WebM，避免即時錄製漏掉短轉場。遇到瀏覽器不支援的格式、多聲道或須維持原音音高的變速片段時，會改用即時錄製。看到「相容模式」時請保持分頁在前景。長影片及高解析度影片需要較多記憶體。
5. DualCut 支援原地編輯字幕、描邊／陰影樣式、匯入／匯出 `.srt` 字幕檔，以及匯出／載入 `.json` 專案設定檔；AutoCut 支援場景分割後單段獨立下載與 Shorts 59 秒快剪。

### 保持動作與聲音連續

- 表演、舞蹈等連續畫面可以用 DualCut 選定起訖。分割後預設直接銜接，想疊化時可在轉場選單調整。
- AutoCut 預設保留短於 0.85 秒的停頓，語音前後各留 0.24 秒。精華片段預設 4.8 秒，按原片順序時會合併相隔 0.4 秒內的相鄰高光。音樂卡點預設每 4 拍切換，素材會依序使用。

**分享前請檢查匯出的整段影片。** 自動偵測可能漏掉側臉、快速移動的人物或短暫出現的畫面。必要時加上手動色塊。原音可能包含個人資訊，可在 PrivacyBlur 加入局部消音／嗶聲或關閉保留原音。

### 音樂卡點與遮蔽

- AutoCut 的音樂卡點以節拍為轉場中點。素材前後沒有足夠畫面做轉場時，該處改用硬切。預設「原速連播」以 1 倍速依序使用每段素材。素材不足一拍時立即接下一段，最後一段播完就連同配樂結束。需要刻意補足節拍時，可另選「自動慢動作」或「定格最後一幀」。
- PrivacyBlur 的人物清單可選「自動」「手動模糊」或「手動清晰」。手動設定優先於自動保護主角。臉部範圍交錯時，重疊處保留遮蔽，手動畫框仍有效。

## 本機開發與部署

請先看[協作指南](AGENTS.md)與[驗收步驟](docs/verification/editors.md)。

網站靜態檔案位於 `public/`（`docs/` 僅存放 Markdown 文件，見 [docs/README.md](docs/README.md)）。從專案根目錄啟動本機伺服器即可使用，無須安裝前端套件。

```sh
python3 -m http.server 8000 --directory public --bind 127.0.0.1
```

開啟 [本機首頁](http://127.0.0.1:8000/)。請透過 HTTP 或 HTTPS 載入模型。若在編輯器新增 Tailwind 類別，請重新產生樣式並提交變更。

```sh
npx --yes tailwindcss@3.4.17 -o public/assets/tailwind.css --minify
```

GitHub Pages 透過 [`.github/workflows/pages.yml`](.github/workflows/pages.yml) 從 `main` 分支的 `public/` 自動發布（請在儲存庫 **Settings → Pages** 將 Source 設為 **GitHub Actions**）。首頁及三個編輯器皆使用相對路徑，可部署到子目錄。

## 第三方資源

下列瀏覽器資源與授權文件存放在 [public/assets/vendor](public/assets/vendor/)。

- Mediabunny 1.66.8 逐幀讀寫媒體，使用 npm 套件內未修改的 `dist/bundles/mediabunny.min.mjs`。見 [MPL 2.0 授權](public/assets/vendor/mediabunny.txt)與[對應版本原始碼封裝檔](https://registry.npmjs.org/mediabunny/-/mediabunny-1.66.8.tgz)。
- Tailwind CSS 3.4.17 編譯樣式與 Lucide 0.460.0 圖示，見 [Tailwind 授權](public/assets/vendor/tailwindcss.txt) 和 [Lucide 授權](public/assets/vendor/lucide.txt)。
- ONNX Runtime Web 1.17.3 的單執行緒 WASM 與 [OpenCV YuNet](https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet) 模型，見 [ONNX Runtime 授權](public/assets/vendor/ort.txt)、[第三方聲明](public/assets/vendor/ort-notices.txt) 和 [YuNet 授權](public/assets/vendor/yunet.txt)。
- 備用引擎採用 TensorFlow.js 4.22.0、@tensorflow-models/blazeface 0.1.0 與 [BlazeFace 模型](https://tfhub.dev/tensorflow/tfjs-model/blazeface/1/default/1)，見 [Apache 2.0](public/assets/vendor/apache-2.0.txt)。
