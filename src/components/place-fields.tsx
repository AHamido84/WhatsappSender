import { getCountries } from "libphonenumber-js";

const countries = new Intl.DisplayNames("ar", { type: "region" });

/** توقيت الشركة ودولة الأرقام المكتوبة من غير كود */
export function PlaceFields({ timezone, country }: { timezone: string; country: string }) {
  return (
    <>
      <label><span className="label">التوقيت</span>
        <select className="field" name="timezone" defaultValue={timezone} dir="ltr">{Intl.supportedValuesOf("timeZone").map((zone) => <option key={zone}>{zone}</option>)}</select>
      </label>
      <label><span className="label">دولة الأرقام المحلية</span>
        <select className="field" name="defaultCountry" defaultValue={country}>{getCountries().map((code) => <option key={code} value={code}>{countries.of(code)}</option>)}</select>
      </label>
    </>
  );
}
