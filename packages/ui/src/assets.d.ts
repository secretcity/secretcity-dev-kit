// The vendor marks are imported as files. `?no-inline` keeps each one a file with its own address
// (the bundler would otherwise fold a small SVG into the script as a data URI).
declare module "*.svg?no-inline" {
  const address: string;
  export default address;
}
declare module "*.png?no-inline" {
  const address: string;
  export default address;
}
