import { tr } from "./i18n.ts";

interface DeviceInfo {
  device: string;
  browser: string;
  mobile: boolean;
}

export function deviceInfo(ua: string | null | undefined): DeviceInfo {
  const s = ua ?? "";
  let device = "Unknown device";
  let mobile = false;
  if (/iPhone/.test(s)) [device, mobile] = ["iPhone", true];
  else if (/iPad/.test(s)) [device, mobile] = ["iPad", true];
  else if (/Android/.test(s)) [device, mobile] = [/Mobile/.test(s) ? "Android phone" : "Android tablet", true];
  else if (/CrOS/.test(s)) device = "Chromebook";
  else if (/Macintosh|Mac OS X/.test(s)) device = "Mac";
  else if (/Windows/.test(s)) device = "Windows PC";
  else if (/Linux/.test(s)) device = "Linux computer";
  else if (/node|curl|wget|undici/i.test(s)) device = "Script";

  let browser = "";
  if (/EdgA?\/|EdgiOS\//.test(s)) browser = "Edge";
  else if (/OPR\/|Opera/.test(s)) browser = "Opera";
  else if (/SamsungBrowser\//.test(s)) browser = "Samsung Internet";
  else if (/Firefox\/|FxiOS\//.test(s)) browser = "Firefox";
  else if (/Chrome\/|CriOS\//.test(s)) browser = "Chrome";
  else if (/Safari\//.test(s)) browser = "Safari";
  return { device, browser, mobile };
}

export function deviceLabel(ua: string | null | undefined): string {
  const d = deviceInfo(ua);
  const device = tr(d.device);
  return d.browser ? `${device} · ${d.browser}` : device;
}
