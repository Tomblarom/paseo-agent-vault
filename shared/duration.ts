export function formatDuration(minutes: number): string {
  if (minutes < 60) return minutes + " min";
  const hours = Math.floor(minutes / 60) + " h";
  return minutes % 60 === 0 ? hours : hours + " " + minutes % 60 + " min";
}
