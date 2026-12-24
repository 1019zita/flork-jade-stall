import type { OfficeScene } from "../scene/office-scene";
import { cheersVisit, coffeeVisit } from "./office/coffee";
import type { OfficeVisit } from "./office/common";
import { filesVisit } from "./office/files";
import { filmVisit } from "./office/film";
import { helpVisit } from "./office/help";
import { highfiveVisit } from "./office/highfive";
import { hintVisit } from "./office/hint";
import { homeVisit } from "./office/home";
import { lunchVisit } from "./office/lunch";
import { nightshiftVisit } from "./office/nightshift";
import { partyVisit } from "./office/party";

/** 工位上的来访戏，每场（或者相近的两场）一个文件（cast/office/）。 */
const OFFICE_VISITS: ReadonlyArray<(scene: OfficeScene) => OfficeVisit> = [
  coffeeVisit,
  cheersVisit,
  highfiveVisit,
  filmVisit,
  lunchVisit,
  homeVisit,
  hintVisit,
  helpVisit,
  filesVisit,
  partyVisit,
  nightshiftVisit,
];

/** 开演时把导演记在场景上：有同事在的时候主角不趴下睡、也不走开去续杯（OfficeScene.company）。 */
export function officeVisits(scene: OfficeScene): readonly OfficeVisit[] {
  return OFFICE_VISITS.map((make) => {
    const visit = make(scene);
    return {
      ...visit,
      begin(director) {
        scene.company = director;
        visit.begin(director);
      },
    };
  });
}
