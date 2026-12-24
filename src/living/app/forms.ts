import type { Form, FormId } from "./form";
import { officeForm } from "./office-form";
import { stallForm } from "./stall-form";

/** 两面里的一面：叫什么、怎么搭。 */
export interface FormEntry {
  readonly id: FormId;
  /** 控制台最底下“翻面”那一行的按钮：上面的字、鼠标停上去的说明。 */
  readonly label: string;
  readonly hint: string;
  /** 网页的标题。 */
  readonly title: string;
  make(seed: number, params: URLSearchParams): Form;
}

export const FORMS: Readonly<Record<FormId, FormEntry>> = {
  stall: {
    id: "stall",
    label: "摆摊",
    hint: "赌石摊的小老板：看石、切石、雕成品",
    title: "Flork 赌石摊",
    make: stallForm,
  },
  office: {
    id: "office",
    label: "上班",
    hint: "写代码的程序员：改 bug、喝咖啡、趴桌上睡，同事常来串门",
    title: "Flork 上班中",
    make: officeForm,
  },
};

export const FORM_IDS = Object.keys(FORMS) as FormId[];

const isFormId = (id: string | null): id is FormId => (FORM_IDS as readonly (string | null)[]).includes(id);

/** 打开时是哪一面：网址里点了名的（`?form=office`）就是那一面，没点名就接着上次停在的那一面，头一回来的看赌石摊。 */
export function firstForm(asked: string | null, remembered: string | null): FormId {
  const id = asked ?? remembered;
  return isFormId(id) ? id : "stall";
}
