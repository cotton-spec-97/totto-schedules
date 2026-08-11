import dotenv from "dotenv";

// リポジトリルートの.env(docker-composeのenv_fileと同じファイル)を読み込む
dotenv.config({ path: "../.env" });

import { scrapScheduleAll } from "./theaterSchedule";
import type { Schedule } from "./theaterSchedule";
import dayjs from "dayjs";
import { google } from "googleapis";
import type { calendar_v3 } from "googleapis";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import "dayjs/locale/ja";
import { pushLineMessage } from "./lineNotify";
import { scrapFanyPerformances, findTicketMatch } from "./fanyTicket";
import type { TicketMatch } from "./fanyTicket";

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.tz.setDefault("Asia/Tokyo");
dayjs.locale("ja");

const CALENDAR_ID = "totto.live.schedule@gmail.com";
// Google Calendar APIがハングした場合に全体が止まらないようにするタイムアウト
const CALENDAR_API_TIMEOUT_MS = 15000;

// 実行モード: "schedule"=新着ライブ情報のみ, "ticket"=チケット先行抽選のみ, 未指定=両方
type Mode = "schedule" | "ticket" | "all";
const mode: Mode = ["schedule", "ticket"].includes(process.argv[2] ?? "")
  ? (process.argv[2] as Mode)
  : "all";

/** 劇場ごとに見出し分けしたLINE通知本文を組み立てる */
const buildGroupedMessage = <T,>(
  title: string,
  items: T[],
  getTheaterName: (item: T) => string,
  formatItem: (item: T) => string
) => {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const theaterName = getTheaterName(item);
    groups.set(theaterName, [...(groups.get(theaterName) ?? []), item]);
  }

  const body = [...groups.entries()]
    .map(
      ([theaterName, groupItems]) =>
        `■${theaterName}\n` + groupItems.map(formatItem).join("\n\n")
    )
    .join("\n\n");

  return `【${title}】${items.length}件\n\n${body}`;
};

/** 新着スケジュールをカレンダーに登録し、まとめて1通LINE通知する */
const checkNewSchedules = async (
  calendar: calendar_v3.Calendar,
  existingEvents: calendar_v3.Schema$Event[]
) => {
  const schedules = await scrapScheduleAll();

  const newSchedules = schedules.filter((schedule) => {
    return !existingEvents.some((event) => {
      // 下記の情報が同一の場合は同じスケジュールとして扱う
      return (
        // 場所
        event.location === schedule.theater.name &&
        // 開始時間
        dayjs(event.start?.dateTime).isSame(dayjs(schedule.start_time))
      );
    });
  });

  if (newSchedules.length === 0) return;

  console.log("----新規スケジュール----");
  console.log(`${newSchedules.length}件の新規スケジュールがあります。`);
  console.log(newSchedules);

  // カレンダーへの登録は逐次実行(APIレート制限回避)。LINE通知は1件ずつ送らず、
  // 最後にまとめて1通だけ送ることで無料枠(200通/月)を消費しないようにする。
  const registeredSchedules: Schedule[] = [];
  for (const schedule of newSchedules) {
    try {
      await calendar.events.insert(
        {
          calendarId: CALENDAR_ID,
          requestBody: {
            summary: schedule.title,
            location: schedule.theater.name,
            description: `${schedule.desc}`,
            start: { dateTime: schedule.start_time, timeZone: "Asia/Tokyo" },
            end: {
              dateTime: schedule.end_time ?? schedule.start_time,
              timeZone: "Asia/Tokyo",
            },
          },
        },
        { timeout: CALENDAR_API_TIMEOUT_MS }
      );
      registeredSchedules.push(schedule);
      console.log(`登録完了: ${schedule.title} (${schedule.theater.name})`);
    } catch (error) {
      console.error(
        `登録に失敗しました: ${schedule.title} (${schedule.theater.name})`,
        error
      );
    }
  }

  if (registeredSchedules.length === 0) return;

  const text = buildGroupedMessage(
    "📣新着ライブ情報",
    registeredSchedules,
    (schedule) => schedule.theater.name,
    (schedule) =>
      `${dayjs(schedule.start_time).format("M/DD(ddd)")}開演${dayjs(
        schedule.start_time
      )
        .tz()
        .format("HH:mm")}\n${schedule.title}`
  );

  const notified = await pushLineMessage(text);
  console.log(
    notified
      ? "新着スケジュールのまとめ通知を送信しました"
      : "新着スケジュールのまとめ通知の送信に失敗しました"
  );
};

/** チケット発売(FANY IDプレミアムメンバー抽選先行)のリマインドをまとめて1通LINE通知する */
const checkTicketPresale = async (
  calendar: calendar_v3.Calendar,
  existingEvents: calendar_v3.Schema$Event[]
) => {
  const pendingEvents = existingEvents.filter(
    (event) => event.extendedProperties?.private?.ticketNotified !== "true"
  );

  console.log(`チケット未確認のイベント: ${pendingEvents.length}件`);
  if (pendingEvents.length === 0) return;

  console.log("FANYチケット情報の取得を開始します");
  const performances = await scrapFanyPerformances();
  console.log(`FANYチケット情報を${performances.length}件取得しました`);

  // まず全イベント分のマッチングだけ済ませ、LINE通知は最後に1通へまとめる
  const matches: {
    event: calendar_v3.Schema$Event;
    match: TicketMatch;
  }[] = [];
  for (const event of pendingEvents) {
    if (!event.location || !event.start?.dateTime || !event.id) continue;

    const match = findTicketMatch(
      event.location,
      event.start.dateTime,
      performances
    );
    if (match) matches.push({ event, match });
  }

  console.log(`チケットマッチ件数: ${matches.length}件`);
  if (matches.length === 0) return;

  const text = buildGroupedMessage(
    "🎫チケット先行抽選のお知らせ",
    matches,
    ({ event }) => event.location ?? "不明な劇場",
    ({ event, match }) => {
      const startTime = event.start!.dateTime!;
      return `${dayjs(startTime).format("M/DD(ddd)")}開演${dayjs(startTime)
        .tz()
        .format("HH:mm")}\n${
        event.summary
      }\nプレミアム先行受付開始: ${dayjs(match.premiumPresaleStart).format(
        "YYYY/MM/DD(ddd) HH:mm"
      )}`;
    }
  );

  const notified = await pushLineMessage(text);
  if (!notified) {
    // LINE通知が失敗した場合はticketNotifiedを立てず、全件を次回リトライさせる
    console.log("チケットまとめ通知の送信に失敗したため、次回リトライします");
    return;
  }

  for (const { event, match } of matches) {
    try {
      await calendar.events.patch(
        {
          calendarId: CALENDAR_ID,
          eventId: event.id!,
          requestBody: {
            description: `${
              event.description ?? ""
            }\n\n--- チケット情報 ---\n${match.infoText}`,
            extendedProperties: {
              private: {
                ticketNotified: "true",
                premiumPresaleStart: match.premiumPresaleStart,
              },
            },
          },
        },
        { timeout: CALENDAR_API_TIMEOUT_MS }
      );
      console.log(
        `チケット情報を記録しました: ${event.summary} (${event.location})`
      );
    } catch (error) {
      console.error(
        `カレンダー更新に失敗しました: ${event.summary} (${event.location})`,
        error
      );
    }
  }
};

(async () => {
  const auth = new google.auth.GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/calendar"],
  });
  const calendar = google.calendar({ version: "v3", auth });

  // 既存のスケジュールを取得(新着チェック・チケットチェックの両方で使う)
  const eventList = await calendar.events.list(
    {
      calendarId: CALENDAR_ID,
      maxResults: 1000,
      timeMax: dayjs().add(4, "month").startOf("month").format(),
      timeMin: dayjs().subtract(1, "day").format(),
    },
    { timeout: CALENDAR_API_TIMEOUT_MS }
  );
  const existingEvents = eventList.data.items ?? [];

  if (mode === "schedule" || mode === "all") {
    await checkNewSchedules(calendar, existingEvents);
  }

  if (mode === "ticket" || mode === "all") {
    try {
      await checkTicketPresale(calendar, existingEvents);
    } catch (error) {
      console.error("チケット発売リマインド処理でエラーが発生しました", error);
    }
  }
})()
  .catch((error) => {
    console.error("処理中に予期しないエラーが発生しました", error);
    process.exitCode = 1;
  })
  .finally(() => {
    // fetch/googleapisのkeep-aliveソケットが残りプロセスが自然終了しないことがあるため明示的に終了する
    process.exit(process.exitCode ?? 0);
  });
