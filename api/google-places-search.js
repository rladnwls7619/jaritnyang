// GET /api/google-places-search?query=강남 카페&display=5
// Vercel serverless function (server.js의 handleGooglePlacesSearch 이식)
const { handlePlacesRequest, clampDisplay } = require("./_google-places");

module.exports = async (req, res) => {
  await handlePlacesRequest(req, res, (query) => {
    const textQuery = String(query.query || "").trim();
    if (!textQuery) {
      return {
        error: {
          error: "query is required",
          code: "QUERY_REQUIRED",
          message: "검색어(query)를 입력해주세요.",
        },
      };
    }
    return {
      url: "https://places.googleapis.com/v1/places:searchText",
      body: {
        textQuery,
        languageCode: "ko",
        regionCode: "KR",
        pageSize: clampDisplay(query.display, 5, 5),
      },
    };
  });
};
