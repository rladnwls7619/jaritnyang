// GET /api/google-places-nearby?lat=37.5&lng=127.0&category=cafe&display=8
// Vercel serverless function (server.js의 handleGooglePlacesNearby 이식)
const { handlePlacesRequest, clampDisplay, getGoogleIncludedTypes } = require("./_google-places");

module.exports = async (req, res) => {
  await handlePlacesRequest(req, res, (query) => {
    const lat = Number(query.lat);
    const lng = Number(query.lng);
    if (
      !Number.isFinite(lat) ||
      !Number.isFinite(lng) ||
      lat < -90 ||
      lat > 90 ||
      lng < -180 ||
      lng > 180
    ) {
      return {
        error: {
          error: "valid lat and lng are required",
          code: "INVALID_COORDINATES",
          message: "유효한 위도(lat)와 경도(lng)가 필요합니다.",
        },
      };
    }

    const category = ["all", "cafe", "food", "study"].includes(query.category)
      ? query.category
      : "all";
    const body = {
      languageCode: "ko",
      regionCode: "KR",
      maxResultCount: clampDisplay(query.display, 8, 10),
      locationRestriction: {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: 1200,
        },
      },
    };
    const includedTypes = getGoogleIncludedTypes(category);
    if (includedTypes.length) body.includedTypes = includedTypes;

    return { url: "https://places.googleapis.com/v1/places:searchNearby", body };
  });
};
