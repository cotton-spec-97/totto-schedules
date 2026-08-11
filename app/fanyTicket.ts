import dayjs from "dayjs";

const TALENT_KEYWORD = "トット";
const PREMIUM_SALE_NAME = "FANY IDプレミアムメンバー抽選先行";
const RAW_DATETIME_FORMAT = "YYYYMMDDHHmmss";

type FanyApiSale = {
  sales_name: string;
  sales_start_datetime_raw: string;
  sales_end_datetime_raw: string;
};

type FanyApiPerformance = {
  venue_name: string;
  performance_date: string;
  start_time: string;
  performance_sales: FanyApiSale[];
};

type FanyApiResponse = {
  performances: FanyApiPerformance[];
};

type FanySale = {
  name: string;
  startRaw: string;
  endRaw: string;
};

type FanyPerformance = {
  venueName: string;
  performanceDate: string;
  startTime: string;
  sales: FanySale[];
};

export type TicketMatch = {
  premiumPresaleStart: string;
  infoText: string;
};

const stripTags = (text: string) => text.replace(/<[^>]+>/g, "");

/** FANYの表記(例: "ルミネtheよしもと（東京都）")から劇場名部分だけを取り出す */
const stripVenueSuffix = (venueName: string) =>
  venueName.replace(/[（(][^）)]*[）)]\s*$/, "");

const parsePerformance = (raw: FanyApiPerformance): FanyPerformance => {
  const dateMatch = stripTags(raw.performance_date).match(
    /(\d{4})\/(\d{2})\/(\d{2})/
  );
  const performanceDate = dateMatch
    ? `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`
    : "";
  const startTime = raw.start_time
    ? `${raw.start_time.slice(0, 2)}:${raw.start_time.slice(2, 4)}`
    : "";

  return {
    venueName: stripVenueSuffix(raw.venue_name),
    performanceDate,
    startTime,
    sales: (raw.performance_sales ?? []).map((sale) => ({
      name: sale.sales_name,
      startRaw: sale.sales_start_datetime_raw,
      endRaw: sale.sales_end_datetime_raw,
    })),
  };
};

/** 「トット」出演公演をFANYチケットの横断検索APIから取得する(劇場ごとのURL/venue_idは不要) */
export const scrapFanyPerformances = async (): Promise<FanyPerformance[]> => {
  const performances: FanyPerformance[] = [];
  let offset = 0;

  // 念のため上限を設けて無限ループを防ぐ(1ページ10件 x 50 = 500件まで)
  for (let page = 0; page < 50; page++) {
    const res = await fetch(
      `https://ticket.fany.lol/search/event_more?keywords=${encodeURIComponent(
        TALENT_KEYWORD
      )}&offset=${offset}`,
      { signal: AbortSignal.timeout(10000) }
    );

    if (!res.ok) {
      console.error(`FANYチケットの取得に失敗しました: ${res.status}`);
      break;
    }

    const data = (await res.json()) as FanyApiResponse;
    if (data.performances.length === 0) break;

    performances.push(...data.performances.map(parsePerformance));
    offset += data.performances.length;
  }

  return performances;
};

const formatSaleWindow = (sale: FanySale) => {
  const start = dayjs(sale.startRaw, RAW_DATETIME_FORMAT).format(
    "YYYY/MM/DD HH:mm"
  );
  const end = dayjs(sale.endRaw, RAW_DATETIME_FORMAT).format(
    "YYYY/MM/DD HH:mm"
  );
  return `■${sale.name}\n受付期間：${start}〜${end}`;
};

/**
 * 劇場名(カレンダーの`location`)と開演日時(ISO文字列)から該当公演を探し、
 * 「FANY IDプレミアムメンバー抽選先行」の受付開始日時が見つかれば返す
 */
export const findTicketMatch = (
  theaterName: string,
  startTime: string,
  performances: FanyPerformance[]
): TicketMatch | undefined => {
  const scheduleDate = dayjs(startTime).format("YYYY-MM-DD");
  const scheduleTime = dayjs(startTime).format("HH:mm");

  const matched = performances.find(
    (performance) =>
      performance.venueName === theaterName &&
      performance.performanceDate === scheduleDate &&
      performance.startTime === scheduleTime
  );

  const premiumSale = matched?.sales.find((sale) =>
    sale.name.includes(PREMIUM_SALE_NAME)
  );

  if (!matched || !premiumSale) return undefined;

  return {
    premiumPresaleStart: dayjs(
      premiumSale.startRaw,
      RAW_DATETIME_FORMAT
    ).format(),
    infoText: matched.sales.map(formatSaleWindow).join("\n\n"),
  };
};
