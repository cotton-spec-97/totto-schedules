import { chromium } from "playwright";
import type { Page, Locator } from "playwright";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc";
import timezone from "dayjs/plugin/timezone";
import { google } from "googleapis";

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.tz.setDefault("Asia/Tokyo");

export type Theater = {
  name: string;
  url: string;
};

export type Schedule = {
  title: string;
  date: string;
  open_time: string | undefined;
  start_time: string | undefined;
  end_time: string | undefined;
  theater: Theater;
  desc: string | undefined;
};

const theaters: Array<Theater> = [
  {
    name: "神保町よしもと漫才劇場",
    url: "https://jimbocho-manzaigekijyo.yoshimoto.co.jp/schedule/",
  },
  {
    name: "なんばグランド花月",
    url: "https://ngk.yoshimoto.co.jp/schedule/",
  },
  {
    name: "ルミネtheよしもと",
    url: "https://lumine.yoshimoto.co.jp/schedule/",
  },
  {
    name: "よしもと祇園花月",
    url: "https://gion.yoshimoto.co.jp/schedule/",
  },
  {
    name: "よしもと漫才劇場",
    url: "https://manzaigekijyo.yoshimoto.co.jp/schedule/",
  },
  {
    name: "森ノ宮よしもと漫才劇場",
    url: "https://morinomiya-manzaigekijyo.yoshimoto.co.jp/schedule/",
  },
  // {
  //   name: "ヨシモト∞ドームⅠ",
  //   url: "https://mugendai-dome.yoshimoto.co.jp/schedule/",
  // },
  // {
  //   name: "ヨシモト∞ドームⅡ",
  //   url: "https://mugendai-dome.yoshimoto.co.jp/schedule/",
  // },
  {
    name: "よしもと幕張イオンモール劇場",
    url: "https://makuhari.yoshimoto.co.jp/schedule/",
  },
  {
    name: "大宮ラクーンよしもと劇場",
    url: "https://omiya.yoshimoto.co.jp/schedule/",
  },
  {
    name: "よしもと福岡 大和証券/CONNECT劇場",
    url: "https://fukuokagekijyo.yoshimoto.co.jp/schedule/",
  },
  {
    name: "沼津ラクーンよしもと劇場",
    url: "https://numazu.yoshimoto.co.jp/schedule/",
  },
  {
    name: "よしもと道頓堀シアター",
    url: "https://dotonbori.yoshimoto.co.jp/schedule/",
  },
  {
    name: "渋谷よしもと漫才劇場",
    url: "https://shibuya-manzaigekijyo.yoshimoto.co.jp/schedule/",
  },
];

const talentName = "トット" as const;

const formatSchedule = (text: string, date: dayjs.Dayjs, theater: Theater) => {
  const day = date.format("YYYY-MM-DD");
  const [liveTitle, time, description] = text.split(/\n/);
  const [open_time, start_time, end_time] = time.match(/\d\d[:]\d\d/g) ?? [
    "",
    "",
    "",
  ];
  const schedule: Schedule = {
    title: liveTitle,
    date: dayjs(`${day}`).format(),
    open_time: open_time
      ? dayjs.tz(`${day}T${open_time}:00`).format()
      : undefined,
    start_time: start_time
      ? dayjs.tz(`${day}T${start_time}:00`).format()
      : undefined,
    end_time: end_time ? dayjs.tz(`${day}T${end_time}:00`).format() : undefined,
    theater,
    desc: description,
  };
  return schedule;
};

/** 日毎のスケジュールチェック */
const dayScheduleSearch = async (
  daySchedule: Locator,
  monthIndex: number,
  theater: Theater
) => {
  const day = await daySchedule.locator(".schedule-date").innerText();
  const date = dayjs()
    .startOf("month")
    .add(monthIndex, "month")
    .set("date", Number(day));

  const liveInfo = await daySchedule.locator(".schedule-time").all();
  const liveInfoText = await Promise.all(
    liveInfo.map((info) => info.innerText())
  );

  return liveInfoText.map((item) => formatSchedule(item, date, theater));
};

/** 月毎のスケジュールをチェックする */
const monthScheduleSearch = async (
  page: Page,
  monthIndex: number,
  theater: Theater
) => {
  const monthSchedule: Array<Schedule> = [];

  // 1ヶ月分のスケジュールを取得
  const schedules = await page.locator(".schedule-block").all();

  for (let dayIndex = 0; schedules.length > dayIndex; dayIndex++) {
    monthSchedule.push(
      ...(await dayScheduleSearch(schedules[dayIndex], monthIndex, theater))
    );
  }

  return monthSchedule;
};

/** 特定の芸人のスケジュールに絞る */
const selectSchedules = (schedules: Array<Schedule>, talentName: string) => {
  return schedules.filter(({ desc }) => {
    return desc?.includes(talentName);
  });
};

/** 劇場のスケジュールを取得する */
export const scrapScheduleAll = async () => {
  const results = await Promise.allSettled(
    theaters.map((theater) => scrapSchedule(theater))
  );
  const parseSchedules = results.flatMap((result) => {
    if (result.status === "rejected") {
      console.error(result.reason);
      return [];
    }
    return result.value;
  });

  return parseSchedules;
};

export const scrapSchedule = async (theater: Theater) => {
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();

  const tabs = ["今月", "来月", "再来月"];
  const parseSchedules: Array<Schedule> = [];

  console.log(`start: ${theater.name}`);
  await page.goto(theater.url);

  try {
    // 3ヶ月分のスケジュールを確認する
    for (let monthIndex = 0; tabs.length > monthIndex; monthIndex++) {
      await page.click(`.calendar-month li:nth-child(${monthIndex + 1}) a`);
      const schedules = await monthScheduleSearch(page, monthIndex, theater);
      parseSchedules.push(...selectSchedules(schedules, talentName));
    }
  } catch (error) {
    throw new Error("エラーが発生しました");
  } finally {
    await browser.close();
  }

  return parseSchedules;
};
