# 影片編輯器驗收

## 編碼能力與測試預期

有聲 MP4 在支援 AAC 時須通過逐幀時間戳驗證。缺少 AAC 時，多段轉場會優先改用 WebM 並仍需驗證 60 幀與四段畫面。單段編碼器明確回傳空值時，改驗即時錄製的 MP4 格式、可解碼畫面、長度與音軌。70 幀連播固定使用 WebM，讓沒有 AAC 的環境也能檢查逐幀輸出。

## 重跑方式

從儲存庫根目錄執行。單元測試只需 Node.js，Pages 工作流程會在部署前執行。

```sh
node --test tests/*.test.cjs
git diff --check
```

整合測試另需 Playwright 和相符的 Chromium，網站本身沒有新增執行期套件。若本機尚未安裝，可將測試工具放在暫存目錄。

```sh
tools_dir=$(mktemp -d)
npm install --prefix "$tools_dir" playwright
"$tools_dir/node_modules/.bin/playwright" install chromium
NODE_PATH="$tools_dir/node_modules" node tests/browser.cjs
NODE_PATH="$tools_dir/node_modules" node tests/browser.cjs --long
PW_CHANNEL=chromium MP4_INPUT=1 NODE_PATH="$tools_dir/node_modules" node tests/browser.cjs
PW_CHANNEL=chromium PROFILE_AUDIO=1 NODE_PATH="$tools_dir/node_modules" node tests/browser.cjs
PW_CHANNEL=chromium WEBM_ONLY=1 NODE_PATH="$tools_dir/node_modules" node tests/browser.cjs
PW_CHANNEL=chromium WEBM_ONLY=1 NODE_PATH="$tools_dir/node_modules" node tests/browser.cjs --long
```

[瀏覽器腳本](../../tests/browser.cjs)攔截測試頁的請求並從本機 public 提供檔案，不需要啟動伺服器。測試在記憶體產生帶音軌的紅綠畫面和人物軌道。測試頁會注入讀取編輯器狀態的函式。長片測試會即時產生 62 秒影片再逐幀編碼快剪。`PW_CHANNEL=chromium` 使用完整 Chromium，`MP4_INPUT=1` 將測試輸入改為 MP4，`PROFILE_AUDIO=1` 量測五分鐘合成音訊分析時的緩衝區用量。`WEBM_ONLY=1` 在測試頁模擬無法錄製 MP4 的環境並檢查匯出的 WebM 格式。

## 2026-12-24 原速連播

- Node 共 13 項測試通過。涵蓋剩餘 0.35 秒素材、接續不同來源、接近拍點的切換、轉場前後不重用畫面，以及既有慢動作和定格選項。
- `tests/browser.cjs` 加入逐幀比對，可用 `FLOW_ONLY=1` 單獨執行。輸入為 30 FPS 的 70 張不同畫面，音軌長 4 秒，另有 12 秒無聲配樂。從 1.87 秒續播，經過第 2 秒時速度仍為 1，沒有暫停或重新定位。時間軸在約 2.33 秒結束。
- 重現舊版 WebM 每三幀重複畫面的情況，修正後 MP4 和 WebM 成品皆逐幀解碼，白條從 4 像素逐幀增長至 280 像素，70 幀各出現一次。若原片與輸出幀率不同，幀數會依輸出幀率換算。

## 2026-12-24 流暢度修正後

- Node 單元測試共 10 項通過。新增連續素材共用解碼器，以及混音跨越四個封包和兩個輸出區塊的 4,096 組雙聲道樣本比對。
- Chromium 實測，DualCut 在 1.2 秒分割後保留片長。從 0.9 秒播到約 1.57 秒，跨過切點沒有重新定位。AutoCut 每 0.3 秒一個連續鏡頭，跨過三個切點同樣沒有重新定位。
- 刻意在第 9 幀阻塞 180 毫秒。快剪使用 62 秒的合成素材，從片頭輸出 MP4 約 58.99 秒，WebM 約 58.97 秒。兩者均為 720×1280，預期與實際均有 1,769 幀。相對首幀的時間戳與 30 FPS 網格差異分別為 0 與最多約 0.34 毫秒。從第 60 秒快剪剩餘約 1.97 秒，靜音後無音軌。
- 短片另解碼檢查移動白條，WebM 每隔 0.2 秒取樣七次，寬度從 12 像素逐次增加至 132 像素。四個節拍的 0.2 秒轉場保留 60 幀，顏色依序紅、綠、紅、綠。取消重試及變速保留原音的即時錄製路徑也通過。
- 分析使用模擬音量曲線，輸出測試使用無聲音軌。以上數字只代表測試素材，尚未驗證使用者的實際拍攝檔、裝置或主觀聽感。

## 2026-12-24 原版即時錄製基準

Node.js 26.15.0、Playwright 1.66.0、Chromium 160 無頭模式。短片及長片皆分別驗證 WebM 和 MP4。下列秒數是測試讀回值，錄製速度和封裝可能造成些微差異。

| 功能 | 驗收方式與結果 |
| --- | --- |
| 錄製生命週期與時間軸 | [錄製測試](../../tests/recording.test.cjs)與[時間軸測試](../../tests/timeline.test.cjs)共 8 項通過。涵蓋啟動失敗、錯誤接停止、空檔、提早停止、取消重試、快剪、轉場和短素材。 |
| DualCut 快剪 | 62 秒素材從片頭輸出 MP4 約 58.95 秒、WebM 約 58.90 秒，均為 720×1280，含音軌。第 60 秒起算分別約 1.97 秒與 1.94 秒，靜音後無音軌。讀回畫面分別為紅色及綠色。 |
| DualCut 其他操作 | 3 秒測試片加入配樂，取消一般匯出後以兩倍速重試，約 1.49 秒，保留橫式及音軌。兩倍速從 1.2 秒處快剪至片尾約 0.28 秒，無音軌。390 與 1440 像素寬度下快剪區完整顯示。 |
| AutoCut | 取消去靜音保留舊剪輯。使用 0.6 秒畫面填滿 1 秒，在第 0.8 秒續播，慢動作對應來源第 0.48 秒，定格停在第 0.6 秒。兩種模式接回原速，3 段匯出皆約 3 秒。 |
| PrivacyBlur | 模擬雙人靠近、交錯和分開，以三種樣式比對預覽及匯出畫布共 12 組。讀回影片交集為黑色，保留音軌。模擬無法建立音訊處理器，顯示提示並停止匯出。 |

## 效能與限制

- 四段各 0.5 秒的紅綠畫面套用 0.2 秒轉場，MP4 讀回約 2.01 秒，WebM 約 1.97 秒。兩者都按紅、綠、紅、綠切換。完整 Chromium 各有一次實測播放 60 幀沒有掉幀。精簡無頭瀏覽器播放 MP4 時曾回報 60 幀中掉了 10 幀。這是播放器統計，未證實檔案有缺幀。
- 本機 Node.js 以 1,000 個片段重複取得時間軸 3,000 次，原先每次重算約共 394 毫秒，改為編輯後才重建，單次試跑共約 0.57 毫秒。這項測量只涵蓋時間軸計算。
- 以 64 MiB 輸入緩衝區模擬原本的整份複製，會多配置 64 MiB。現在直接送入解碼器，仍需要完整讀取檔案和容納解碼後的音訊。另以 5 分鐘 48 kHz 單聲道 WAV 執行分析，得到 15,000 個音量樣本。每 10 毫秒取樣一次，Chromium 的緩衝區用量峰值約 83 MiB，包含合成測試資料，並非整個程序的記憶體峰值。
- 合成軌道用於隔離遮蔽邏輯，不能代表真人偵測準確率。分享之前仍需檢查整支影片。Safari、實體手機和 YouTube 上傳結果未驗證。
