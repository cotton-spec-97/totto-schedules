import { scrapSchedule } from "./theaterSchedule";
import type { Schedule } from "./theaterSchedule";
import dayjs from "dayjs";
import { google } from "googleapis";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.tz.setDefault("Asia/Tokyo");

(async () => {
  // スクレイピング
  const schedules = await scrapSchedule();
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
          end: { dateTime: schedule.end_time, timeZone: "Asia/Tokyo" },
        },
      });
    })
  );

  console.log("----新規スケジュール----");
  console.log(newSchedules);
})();
