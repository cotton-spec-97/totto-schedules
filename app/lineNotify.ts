/** 送信できたかどうかをboolean で返す(失敗時に呼び出し元がカレンダーへの既読フラグを立てないようにするため) */
export const pushLineMessage = async (text: string): Promise<boolean> => {
  const body = {
    to: process.env.LINE_USER_ID,
    messages: [{ type: "text", text: text.slice(0, 5000) }],
  };

  try {
    const res = await fetch("https://api.line.me/v2/bot/message/push", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${process.env.LINE_CHANNEL_ACCESS_TOKEN}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) {
      console.error(`LINE通知に失敗しました: ${res.status} ${await res.text()}`);
      return false;
    }

    return true;
  } catch (error) {
    console.error("LINE通知でエラーが発生しました", error);
    return false;
  }
};
