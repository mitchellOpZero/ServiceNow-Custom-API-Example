/**
 * Custom_ServiceNow_API
 *
 * Barebones example Script Include for a custom ServiceNow API.
 *
 * The MCP server does not call the Table API directly.
 * It sends action-based JSON to your Scripted REST API, and this Script Include decides what is allowed.
 *
 * Defaults are plain code values in initialize().
 * No ServiceNow system properties are required.
 *
 * WARNING: If enable_script=true, the caller can run server-side JavaScript.
 * That means GlideRecord access and possible writes/deletes depending on the API user's roles.
 * Use this only in a controlled dev/admin context.
 */
var Custom_ServiceNow_API = Class.create();
Custom_ServiceNow_API.prototype = {
    initialize: function() {
        // Default for this demo: allow any table the integration user can access.
        this.allowedTables = null;

        // Optional: restrict to specific tables instead.
        // this.allowedTables = this._csv([
        //     'incident',
        //     'problem',
        //     'change_request',
        //     'sys_script',
        //     'sys_script_include',
        //     'sys_db_object',
        //     'sys_dictionary'
        // ].join(','));

        this.maxLimit = 500;
        this.enableScript = true;
    },

    execute: function(params) {
        params = params || {};
        var action = params.action + '';

        try {
            if (action === 'query') return this._ok(this._query(params));
            if (action === 'get') return this._ok(this._get(params));
            if (action === 'schema') return this._ok(this._schema(params));
            if (action === 'script') {
                var scriptResult = this._script(params);
                if (scriptResult.blocked) {
                    return {
                        success: false,
                        blocked: true,
                        error: scriptResult.error
                    };
                }
                return this._ok(scriptResult);
            }

            return {
                success: false,
                error: 'Unknown action: ' + action + '. Allowed actions: query, get, schema, script'
            };
        } catch (e) {
            return {
                success: false,
                error: e.getMessage ? e.getMessage() : String(e)
            };
        }
    },

    _query: function(params) {
        var gr = this._requireAllowedTable(params.table);
        if (params.query) gr.addEncodedQuery(params.query + '');
        gr.setLimit(this._limit(params.limit));
        gr.query();

        var records = [];
        while (gr.next()) {
            records.push(this._recordToObject(gr, params.fields));
        }

        return {
            table: params.table + '',
            count: records.length,
            records: records
        };
    },

    _get: function(params) {
        if (!params.sys_id) throw new Error('sys_id is required');

        var gr = this._requireAllowedTable(params.table);
        if (!gr.get(params.sys_id + '')) {
            return {
                found: false,
                table: params.table + '',
                error: 'Record not found'
            };
        }

        return {
            found: true,
            table: params.table + '',
            record: this._recordToObject(gr, params.fields)
        };
    },

    _schema: function(params) {
        if (!params.table) throw new Error('table is required');
        this._assertAllowedTable(params.table + '');

        var table = params.table + '';
        var tableRecord = new GlideRecord('sys_db_object');
        tableRecord.addQuery('name', table);
        tableRecord.setLimit(1);
        tableRecord.query();
        if (!tableRecord.next()) return { error: 'Table not found: ' + table };

        var hierarchy = [];
        var seenTables = {};
        function addTable(name) {
            name = name + '';
            if (name && !seenTables[name]) {
                seenTables[name] = true;
                hierarchy.push(name);
            }
        }

        addTable(table);
        try {
            var tu = new TableUtils(table);
            var parents = tu.getTables();
            for (var p = 0; p < parents.size(); p++) addTable(parents.get(p) + '');
        } catch (e) {}

        var fields = [];
        var seenFields = {};
        for (var i = 0; i < hierarchy.length; i++) {
            var dict = new GlideRecord('sys_dictionary');
            dict.addQuery('name', hierarchy[i]);
            dict.addQuery('element', '!=', '');
            dict.addQuery('internal_type', '!=', 'collection');
            dict.orderBy('position');
            dict.orderBy('element');
            dict.query();

            while (dict.next()) {
                var element = dict.getValue('element') || '';
                if (!element || seenFields[element]) continue;
                seenFields[element] = true;
                fields.push({
                    name: element,
                    label: dict.getValue('column_label') || dict.getDisplayValue('column_label') || element,
                    type: dict.getDisplayValue('internal_type') || dict.getValue('internal_type') || '',
                    mandatory: dict.getValue('mandatory') === 'true' || dict.getValue('mandatory') === '1',
                    reference: dict.getValue('reference') || null,
                    max_length: dict.getValue('max_length') || '',
                    source_table: hierarchy[i]
                });
            }
        }

        return {
            table: table,
            label: tableRecord.getValue('label') || tableRecord.getDisplayValue('label') || table,
            hierarchy: hierarchy,
            field_count: fields.length,
            fields: fields
        };
    },

    _script: function(params) {
        if (!this.enableScript) {
            return {
                blocked: true,
                error: 'Script execution is disabled in the Script Include.'
            };
        }
        if (!params.script) throw new Error('script is required');

        var output = GlideEvaluator.evaluateString(params.script + '');
        return {
            output: this._jsonSafe(output)
        };
    },

    _requireAllowedTable: function(table) {
        table = table + '';
        this._assertAllowedTable(table);
        var gr = new GlideRecord(table);
        if (gr.isValid && !gr.isValid()) throw new Error('Invalid table: ' + table);
        return gr;
    },

    _assertAllowedTable: function(table) {
        if (!table) throw new Error('table is required');
        if (this.allowedTables && !this.allowedTables[table]) {
            throw new Error('Table not allowed by the Script Include table restriction: ' + table);
        }
    },

    _recordToObject: function(gr, fields) {
        var row = { sys_id: gr.getUniqueValue() };
        var i;

        if (fields && fields.length) {
            for (i = 0; i < fields.length; i++) {
                var field = fields[i] + '';
                if (field === 'sys_id') {
                    row.sys_id = gr.getUniqueValue();
                } else if (gr.isValidField(field)) {
                    row[field] = gr.getValue(field);
                }
            }
            return row;
        }

        var defaults = ['number', 'name', 'short_description', 'active', 'sys_created_on', 'sys_updated_on'];
        for (i = 0; i < defaults.length; i++) {
            if (gr.isValidField(defaults[i])) row[defaults[i]] = gr.getValue(defaults[i]);
        }
        return row;
    },

    _limit: function(value) {
        var n = parseInt(value || this.maxLimit, 10) || this.maxLimit;
        if (n < 1) return 1;
        if (n > this.maxLimit) return this.maxLimit;
        return n;
    },

    _csv: function(value) {
        var out = {};
        var parts = (value || '').split(',');
        for (var i = 0; i < parts.length; i++) {
            var item = (parts[i] + '').replace(/^\s+|\s+$/g, '');
            if (item) out[item] = true;
        }
        return out;
    },

    _jsonSafe: function(value) {
        if (value === null || typeof value === 'undefined') return null;
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return value;
        try {
            return JSON.parse(JSON.stringify(value));
        } catch (e) {
            return value + '';
        }
    },

    _ok: function(result) {
        return {
            success: true,
            result: result
        };
    },

    type: 'Custom_ServiceNow_API'
};
