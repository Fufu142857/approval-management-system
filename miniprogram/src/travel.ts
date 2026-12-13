import type { TravelDraftInput } from "../../src/lib/travel";

// Only send editable fields, never the server's applicant, duration or status.
export function travelFields(draft?: TravelDraftInput): TravelDraftInput {
  return {
    title: draft?.title ?? "",
    departure: draft?.departure ?? "",
    destination: draft?.destination ?? "",
    startDate: draft?.startDate || null,
    endDate: draft?.endDate || null,
    purpose: draft?.purpose ?? "",
    companions: draft?.companions ?? "",
    transportation: draft?.transportation ?? "",
    budget: draft?.budget || null,
    remarks: draft?.remarks ?? "",
  };
}
function day(value: string) {
  const date = new Date(value + "T00:00:00Z");
  if (
    !Number.isFinite(date.getTime()) ||
    value < "0001-01-01" ||
    date.toISOString().slice(0, 10) !== value
  )
    throw Error("请选择有效日期");
  return date.getTime() / 86400000;
}
export function duration(form: TravelDraftInput) {
  const start = form.startDate ? day(form.startDate) : null;
  const end = form.endDate ? day(form.endDate) : null;
  if (start === null || end === null) return null;
  if (end < start) throw Error("结束日期不能早于开始日期");
  return end - start + 1;
}

export function travelPayload(form: TravelDraftInput, submit: boolean) {
  const fields = travelFields(form);
  const days = duration(fields);
  const { title, departure, destination, purpose, transportation, budget } =
    fields;
  if (budget !== null && !/^(0|[1-9]\d{0,11})(\.\d{1,2})?$/.test(budget))
    throw Error("预算须为非负金额，最多十二位整数和两位小数");
  if (submit) {
    if (!title.trim() || !departure.trim() || !destination.trim() || !days)
      throw Error("请填写标题、出发地、目的地和起止日期");
    if (!purpose.trim() || !transportation.trim() || budget === null)
      throw Error("请填写出差目的、交通方式和预算");
  }
  return fields;
}
