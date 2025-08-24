import { scrapScheduleAll } from "./theaterSchedule";
import type { Schedule } from "./theaterSchedule";
import dayjs from "dayjs";
import { google } from "googleapis";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { TwitterApi } from "twitter-api-v2";
import "dayjs/locale/ja";

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.tz.setDefault("Asia/Tokyo");
dayjs.locale("ja");

(async () => {
  // スクレイピング
  const schedules = await scrapScheduleAll();
  const auth = new google.auth.GoogleAuth({
    scopes: ["https://www.googleapis.com/auth/calendar"],
  });
  const calendar = google.calendar({ version: "v3", auth });

  // 既存のスケジュールを取得
  const eventList = await calendar.events.list({
    calendarId: "totto.live.schedule@gmail.com",
    maxResults: 1000,
    timeMax: dayjs().add(4, "month").startOf("month").format(),
    timeMin: dayjs().subtract(1, "day").format(),
  });

  // 新規スケジュール
  const newSchedules = schedules.filter((schedule) => {
    return !eventList.data.items?.some((event) => {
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

  // カレンダーに予定を登録
  Promise.all(
    newSchedules.map((schedule) => {
      return calendar.events.insert({
        auth,
        calendarId: "totto.live.schedule@gmail.com",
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
      });
    })
  );

  console.log("----新規スケジュール----");
  console.log(`${newSchedules.length}件の新規スケジュールがあります。`);
  console.log(newSchedules);

  const client = new TwitterApi({
    appKey: process.env.TWITTER_API_KEY,
    appSecret: process.env.TWITTER_API_SECRET,
    accessToken: process.env.TWITTER_ACCESS_TOKEN,
    accessSecret: process.env.TWITTER_ACCESS_SECRET,
  });

  Promise.all(
    newSchedules.map((schedule) => {
      const text = `【📣新着ライブ情報】\n${dayjs(schedule.start_time).format(
        "M/DD(ddd)"
      )}開演${dayjs(schedule.start_time).tz().format("HH:mm")}\n${
        schedule.title
      }\n${schedule.theater.name}\n${schedule.desc}`;

      return client.v2.tweet(
        text.length > 140 ? text.substring(0, 139) + "…" : text
      );
    })
  );
})();
