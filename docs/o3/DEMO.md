# O3 修改模式 Demo

在整合版執行 `npm ci` 和 `npm run dev`。用工具列的 **Load Saved JSON** 開啟同目錄的 [modification-demo.json](modification-demo.json)。

1. 右鍵點 **Linear** 標籤或圓點邊框，選 **Modify Submachine**。只有 Linear 邊界高亮。S5 是 Removable，S3 是 Included but fixed，X 是 Unavailable。
2. 點 S5。它應從 Removable 改為 Addable，S4 應改為 Removable，框的位置與大小維持原樣。再點 S5 加回，然後點 S1，提案入口移至 S2。
3. 再右鍵點 Linear。**Modify Submachine** 應停用。選 **Accept Update**，應下載 `state-machine-layout.json`、恢復正常顏色並更新 Linear 的框。重新載入下載檔，確認 S1 在框外，相關入口已更新至 S2。
4. 右鍵點 **Branch** 並進入修改模式，再點入口 R。提案應顯示成員不連通的診斷。選 **Accept Update** 後，診斷、框高亮與提案應保留。選 **Reject Update** 後，顏色恢復，Branch 的正式成員仍為 R、A、B。
5. 修改任一區域期間確認新增節點、建立連線及自動排版按鈕停用，畫布仍可縮放和平移。載入另一份有效文件時，修改模式應結束。
6. 重新載入原始 Demo JSON，右鍵點 **Linear** 並選 **Create Nested Submachine**。內外框起始成員相同。分別從兩個框進入修改模式，確認只有目標框高亮。S5 在外層是 Included but fixed，在內層是 Removable。從內層移除 S5 並 Accept，再載入下載檔，確認 S5 留在 Linear，內框仍是 Linear 的子區域，兩層入口均為 S1。

## 自動瀏覽器驗收

安裝本機 Microsoft Edge，並執行下列命令。測試會自行啟動暫時的本機預覽伺服器，驗證四種配色、邊界命中與高亮、提案期間的正式邊界幾何、Accept 驗證失敗、匯出失敗後重試、Reject、巢狀區域及重新開檔。測試也會確認修改期間的 **Save JSON** 匯出正式文件，以及 20% 縮放時可以點中邊框中央。

```sh
npm run build
npm install --no-save --package-lock=false playwright-core
node tests/browser/o3-modification.mjs
```
