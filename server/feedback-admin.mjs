import { fail } from './http.mjs';

export const feedbackCategories = {
  dining: '餐饮与食堂',
  experience: '网站与地图',
  menu: '菜单纠错',
  other: '其他',
};

export const feedbackSources = {
  home: '顶部导航',
  venue: '食堂详情',
  stall: '窗口详情',
  menu: '菜单纠错',
  about: '关于食光',
  account: '个人主页',
};

const statuses = { pending: '待处理', processed: '已处理' };
const exportLimit = 5000;
const identifier = /^[\w-]{1,100}$/;
const datePattern = /^\d{4}-\d\d-\d\d$/;

function isCalendarDate(value) {
  if (!datePattern.test(value) || value.startsWith('0000')) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function feedbackFilters(params) {
  const status = params.get('status') ?? 'pending';
  if (!Object.hasOwn(statuses, status)) throw fail(400, 'INVALID_FEEDBACK_STATUS');
  const category = params.get('category') || null;
  const venue = params.get('venueId') || null;
  const stall = params.get('stallId') || null;
  const from = params.get('from') || null;
  const to = params.get('to') || null;
  if (
    (category && !Object.hasOwn(feedbackCategories, category)) ||
    (venue && !identifier.test(venue)) ||
    (stall && !identifier.test(stall)) ||
    (from && !isCalendarDate(from)) ||
    (to && !isCalendarDate(to)) ||
    (from && to && from > to)
  )
    throw fail(400, 'INVALID_FEEDBACK_FILTER');
  return [status, category, venue, stall, from, to];
}

export const feedbackFilterSql = `f.status=$1
  AND ($2::text IS NULL OR f.category=$2)
  AND ($3::text IS NULL OR f.venue_id=$3)
  AND ($4::text IS NULL OR f.stall_id=$4)
  AND ($5::date IS NULL OR f.created_at>=($5::date::timestamp AT TIME ZONE 'Asia/Shanghai'))
  AND ($6::date IS NULL OR f.created_at<(($6::date+1)::timestamp AT TIME ZONE 'Asia/Shanghai'))`;

export async function feedbackOptions(db) {
  const { rows: [options] } = await db.query(`
    WITH venues AS (
      SELECT DISTINCT ON (venue_id) venue_id AS id,coalesce(venue_name,venue_id) AS name
      FROM app.feedback f WHERE venue_id IS NOT NULL ORDER BY venue_id,created_at DESC,f.id DESC
    ), stalls AS (
      SELECT DISTINCT ON (venue_id,stall_id) stall_id AS id,venue_id AS "venueId",
        coalesce(stall_name,stall_id) AS name
      FROM app.feedback f WHERE venue_id IS NOT NULL AND stall_id IS NOT NULL
      ORDER BY venue_id,stall_id,created_at DESC,f.id DESC
    )
    SELECT coalesce((SELECT json_agg(venues ORDER BY name,id) FROM venues),'[]'::json) AS venues,
      coalesce((SELECT json_agg(stalls ORDER BY name,"venueId",id) FROM stalls),'[]'::json) AS stalls`);
  return options;
}

const csvFields = [
  '反馈编号', '状态', '分类', '来源', '餐饮地点', '窗口', '补充位置', '反馈内容',
  '提交时间（北京时间）', '处理时间（北京时间）', '附件数量',
];

function csvCell(value) {
  const text = String(value ?? '');
  // Treat user text as literal cells when a spreadsheet opens the export.
  const literal = /^(?:[\t\r\n]|[\s\p{Cf}]*[=+\-@＝＋－＠])/u.test(text) ? `'${text}` : text;
  return `"${literal.replaceAll('"', '""')}"`;
}

export async function feedbackCsv(db, filters) {
  const { rows } = await db.query(
    `SELECT f.id,f.status,f.category,f.source,f.venue_name,f.stall_name,f.location,f.body,
       to_char(f.created_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS') AS created_at,
       to_char(f.processed_at AT TIME ZONE 'Asia/Shanghai','YYYY-MM-DD HH24:MI:SS') AS processed_at,
       (SELECT count(*) FROM app.feedback_attachments a WHERE a.feedback_id=f.id) AS attachments
     FROM app.feedback f WHERE ${feedbackFilterSql}
     ORDER BY f.created_at DESC,f.id DESC LIMIT $7`,
    [...filters, exportLimit + 1],
  );
  if (rows.length > exportLimit) throw fail(400, 'FEEDBACK_EXPORT_LIMIT');
  const records = rows.map((row) => [
    row.id, statuses[row.status], feedbackCategories[row.category],
    row.source && feedbackSources[row.source], row.venue_name, row.stall_name,
    row.location, row.body, row.created_at, row.processed_at, row.attachments,
  ].map(csvCell).join(','));
  return `\uFEFF${[csvFields.join(','), ...records].join('\r\n')}\r\n`;
}
