/**
 * Scripted REST API Resource Script
 *
 * API base path example: /custom_api
 * Full endpoint: POST /api/<your_namespace>/custom_api
 *
 * Route body JSON into Custom_ServiceNow_API.execute(params).
 */
(function process(/*RESTAPIRequest*/ request, /*RESTAPIResponse*/ response) {
    var params;

    try {
        params = request.body.data;
    } catch (e) {
        response.setStatus(400);
        response.setBody({
            success: false,
            error: 'Invalid request body. Expected JSON with an action field.'
        });
        return;
    }

    if (!params || !params.action) {
        response.setStatus(400);
        response.setBody({
            success: false,
            error: 'Missing required field: action'
        });
        return;
    }

    var customApi = new Custom_ServiceNow_API();
    var result = customApi.execute(params);

    if (!result || result.success !== true) {
        response.setStatus(result && result.blocked ? 403 : 500);
        response.setBody(result || {
            success: false,
            error: 'No result returned by Custom_ServiceNow_API'
        });
        return;
    }

    response.setStatus(200);
    response.setBody(result);
})(request, response);
