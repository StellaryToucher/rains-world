export const VIEW_ASSET_ENDPOINT = '/api/webui/providers/world%3Ahouse/panels/view/asset';

export function viewAssetUrl(path) {
  return VIEW_ASSET_ENDPOINT + '?args=' + encodeURIComponent(JSON.stringify([String(path)]));
}
