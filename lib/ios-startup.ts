/**
 * iOS picks a startup image by CSS size and pixel ratio, so each entry is a
 * device class rather than an image size. The PNG is width and height times
 * dpr. Regenerate public/ios when an entry or app/icon.svg changes.
 */
type Device = {
  name: string;
  width: number;
  height: number;
  dpr: number;
};

const DEVICES: Device[] = [
  { name: "iphone-430x932-3x", width: 430, height: 932, dpr: 3 },
  { name: "iphone-402x874-3x", width: 402, height: 874, dpr: 3 },
  { name: "iphone-393x852-3x", width: 393, height: 852, dpr: 3 },
  { name: "iphone-390x844-3x", width: 390, height: 844, dpr: 3 },
  { name: "iphone-375x812-3x", width: 375, height: 812, dpr: 3 },
  { name: "iphone-428x926-3x", width: 428, height: 926, dpr: 3 },
  { name: "iphone-414x896-3x", width: 414, height: 896, dpr: 3 },
  { name: "iphone-414x896-2x", width: 414, height: 896, dpr: 2 },
  { name: "iphone-375x667-2x", width: 375, height: 667, dpr: 2 },
  { name: "iphone-414x736-3x", width: 414, height: 736, dpr: 3 },
  { name: "ipad-1024x1366-2x", width: 1024, height: 1366, dpr: 2 },
  { name: "ipad-834x1194-2x", width: 834, height: 1194, dpr: 2 },
  { name: "ipad-820x1180-2x", width: 820, height: 1180, dpr: 2 },
  { name: "ipad-810x1080-2x", width: 810, height: 1080, dpr: 2 },
  { name: "ipad-744x1133-2x", width: 744, height: 1133, dpr: 2 },
  { name: "ipad-768x1024-2x", width: 768, height: 1024, dpr: 2 },
];

export const IOS_STARTUP_IMAGES = DEVICES.map(({ name, width, height, dpr }) => ({
  url: `/ios/${name}.png`,
  media:
    `(device-width: ${width}px) and (device-height: ${height}px) ` +
    `and (-webkit-device-pixel-ratio: ${dpr}) and (orientation: portrait)`,
}));
