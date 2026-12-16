📢 Angela 系統公告
Angela 系統更新
Angela System Update
@Angela Update News
本次更新涵蓋卡池系統、AI 聊天、翻譯系統，以及全新聖誕信件活動。

This update covers the gacha pool system, AI chat, translation, and a brand-new Christmas letter event.

---

卡池系統與賽季分類

新增 season 變數，每個人格現在都標記所屬賽季（0 = 常駐），之後新賽季可以直接用數字歸類，不再全部混在一起。

第十次瓦夜（楔事務所）與第八賽季（高級訂製服）分成兩個獨立卡池，不再共用同一個池子。

第八賽季補齊高級訂製服全系列人格：緋紅之神辛克萊、漆黑 B2F 紡巢格里高爾、紅櫻精品店以實瑪利、漆黑鞋履館良秀、修改店羅佳、漆黑品牌經理唐吉訶德等全部加入機率提升名單。

Gacha Pools & Season Tagging

Added a season variable to mark every Identity with its season number (0 = standard pool), making future season grouping much easier.

Walpurgisnacht X (Wedge Office) and Season 8 (Haute Couture) are now two separate banners instead of sharing one.

Season 8 Haute Couture identities are now complete: The Crimson God of Le Rouge Sinclair, Le Noir B2F Skein Nest Gregor, Boutique du Rouge Ishmael, Le Noir Footwear Hall Ryoshu, Alteration Shop Rodion, Le Noir Brand Manager Don Quixote, all added to the rate-up list.

---

聖誕信件活動（全新）

新增 /event 指令（目前活動：聖誕信件）。

寫一封匿名信放進聖誕襪，12 月 25 日開始每天可以打開一封別人寫的信，同一個人寫的信不會重複收到。打開信有機會獲得 Starcoins 小禮物。

整個活動強調匿名 — 不會顯示誰寫的，也不會透露收信人是誰。

Christmas Letter Event (New)

New /event command (currently: Christmas letters).

Write an anonymous letter, then starting December 25th open one letter per day written by someone else. You will never receive a duplicate from the same person. Opening a letter may reward Starcoins.

The entire event is fully anonymous — no sender info, no receiver info.

---

AI 聊天修正

移除博士、小安、光鑽三個人格，現在只剩下 Angela 和安潔菈（傲嬌）兩種。

修正傲嬌人格的「被糾正就立刻投降」毛病 — 現在會先確認事實再決定要不要改口，不會只回「對啦你說得對」然後敷衍帶過。

降低單次回覆的 token 上限（2048 → 700），減少 API 消耗；同時要求回覆控制在 3～4 句，避免長篇大論。

個人長期事實抽取現在只在訊息真的包含個人資訊時才會觸發，減少不必要的 API 呼叫。

縮減群聊共用歷史（14 → 10 則）與個人記憶（8 → 6 則），降低每次請求的上下文長度。

AI Chat Fixes

Removed the Doctor, Xiaoen, and Diamond personas — only Angela and the tsundere persona remain.

Fixed the tsundere persona's "instantly agrees when corrected" behavior — it now verifies facts before deciding whether to change its answer, instead of just saying "you're right" and brushing it off.

Lowered the per-reply token cap (2048 → 700) to reduce API usage; replies are also asked to stay within 3–4 sentences.

Long-term fact extraction now only triggers when the message actually contains personal info, reducing unnecessary API calls.

Reduced shared channel history (14 → 10 messages) and personal memory (8 → 6 messages) to cut context length per request.

---

翻譯系統改進

新增回復訊息翻譯 — 回復某則訊息時，翻譯頻道會同時顯示被回復那則的內容與翻譯，讓上下文一目瞭然。

加入多項防炸機制：單則訊息上限 1500 字、附件最多 3 個、每分鐘最多處理 30 則訊息，避免有人洗版打爆翻譯服務。

Translation System Improvements

Added reply-message translation — when replying to a message, the translation channel now shows the replied-to message content alongside its translation for context.

Added several anti-abuse guards: 1500-character per-message limit, max 3 attachments, and a 30-messages-per-minute processing cap to prevent flooding the translation service.

---

其他

修正惜春活動目前沒有對應的程式碼，等確認活動內容後會補上。

Miscellaneous

The "Cherish Spring" event currently has no corresponding code and will be added once the event details are confirmed.
