export namespace app {
	
	export class DumpStarted {
	    path: string;
	    restore: string;
	
	    static createFrom(source: any = {}) {
	        return new DumpStarted(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.restore = source["restore"];
	    }
	}
	export class ImportFile {
	    token: string;
	    name: string;
	    size: number;
	    options: csvimport.Options;
	
	    static createFrom(source: any = {}) {
	        return new ImportFile(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.token = source["token"];
	        this.name = source["name"];
	        this.size = source["size"];
	        this.options = this.convertValues(source["options"], csvimport.Options);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace csvimport {
	
	export class Options {
	    separator: string;
	    encoding: string;
	    header: boolean;
	    null: string;
	
	    static createFrom(source: any = {}) {
	        return new Options(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.separator = source["separator"];
	        this.encoding = source["encoding"];
	        this.header = source["header"];
	        this.null = source["null"];
	    }
	}
	export class Preview {
	    columns: string[];
	    rows: string[][];
	    problem?: string;
	
	    static createFrom(source: any = {}) {
	        return new Preview(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.columns = source["columns"];
	        this.rows = source["rows"];
	        this.problem = source["problem"];
	    }
	}
	export class Target {
	    connectionUuid: string;
	    database: string;
	    schema: string;
	    table: string;
	
	    static createFrom(source: any = {}) {
	        return new Target(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.connectionUuid = source["connectionUuid"];
	        this.database = source["database"];
	        this.schema = source["schema"];
	        this.table = source["table"];
	    }
	}
	export class Spec {
	    target: Target;
	    options: Options;
	    columns: string[];
	    confirmed: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Spec(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.target = this.convertValues(source["target"], Target);
	        this.options = this.convertValues(source["options"], Options);
	        this.columns = source["columns"];
	        this.confirmed = source["confirmed"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class TableColumn {
	    name: string;
	    type: string;
	    required: boolean;
	    excluded?: string;
	    sequence: boolean;
	
	    static createFrom(source: any = {}) {
	        return new TableColumn(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.type = source["type"];
	        this.required = source["required"];
	        this.excluded = source["excluded"];
	        this.sequence = source["sequence"];
	    }
	}
	export class Table {
	    refusal?: string;
	    columns: TableColumn[];
	    triggers: string[];
	
	    static createFrom(source: any = {}) {
	        return new Table(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.refusal = source["refusal"];
	        this.columns = this.convertValues(source["columns"], TableColumn);
	        this.triggers = source["triggers"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	

}

export namespace dump {
	
	export class Table {
	    schema: string;
	    name: string;
	
	    static createFrom(source: any = {}) {
	        return new Table(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.schema = source["schema"];
	        this.name = source["name"];
	    }
	}
	export class Spec {
	    connUuid: string;
	    database: string;
	    scope: string;
	    schemas: string[];
	    tables: Table[];
	    content: string;
	    format: string;
	
	    static createFrom(source: any = {}) {
	        return new Spec(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.connUuid = source["connUuid"];
	        this.database = source["database"];
	        this.scope = source["scope"];
	        this.schemas = source["schemas"];
	        this.tables = this.convertValues(source["tables"], Table);
	        this.content = source["content"];
	        this.format = source["format"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class Tool {
	    path: string;
	    version: string;
	    major: number;
	
	    static createFrom(source: any = {}) {
	        return new Tool(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.path = source["path"];
	        this.version = source["version"];
	        this.major = source["major"];
	    }
	}
	export class Tools {
	    server: string;
	    needed: number;
	    systemRoots: boolean;
	    tool?: Tool;
	    safeFrom: string;
	    found: Tool[];
	    install: string;
	
	    static createFrom(source: any = {}) {
	        return new Tools(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.server = source["server"];
	        this.needed = source["needed"];
	        this.systemRoots = source["systemRoots"];
	        this.tool = this.convertValues(source["tool"], Tool);
	        this.safeFrom = source["safeFrom"];
	        this.found = this.convertValues(source["found"], Tool);
	        this.install = source["install"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace model {
	
	export class CertificateInfo {
	    subject: string;
	    issuer: string;
	    notAfter: string;
	    expired: boolean;
	
	    static createFrom(source: any = {}) {
	        return new CertificateInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.subject = source["subject"];
	        this.issuer = source["issuer"];
	        this.notAfter = source["notAfter"];
	        this.expired = source["expired"];
	    }
	}
	export class SSH {
	    enabled: boolean;
	    host: string;
	    port: number;
	    user: string;
	    auth: string;
	    keyPath: string;
	
	    static createFrom(source: any = {}) {
	        return new SSH(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.enabled = source["enabled"];
	        this.host = source["host"];
	        this.port = source["port"];
	        this.user = source["user"];
	        this.auth = source["auth"];
	        this.keyPath = source["keyPath"];
	    }
	}
	export class Connection {
	    id: number;
	    uuid: number[];
	    name: string;
	    type: string;
	    host: string;
	    port: number;
	    username: string;
	    database: string;
	    sslMode: string;
	    sslRootCert: string;
	    savePassword: boolean;
	    readOnly: boolean;
	    production: boolean;
	    statementTimeout: number;
	    ssh: SSH;
	
	    static createFrom(source: any = {}) {
	        return new Connection(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.uuid = source["uuid"];
	        this.name = source["name"];
	        this.type = source["type"];
	        this.host = source["host"];
	        this.port = source["port"];
	        this.username = source["username"];
	        this.database = source["database"];
	        this.sslMode = source["sslMode"];
	        this.sslRootCert = source["sslRootCert"];
	        this.savePassword = source["savePassword"];
	        this.readOnly = source["readOnly"];
	        this.production = source["production"];
	        this.statementTimeout = source["statementTimeout"];
	        this.ssh = this.convertValues(source["ssh"], SSH);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Credentials {
	    password: string;
	    sshSecret: string;
	
	    static createFrom(source: any = {}) {
	        return new Credentials(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.password = source["password"];
	        this.sshSecret = source["sshSecret"];
	    }
	}
	
	export class Tab {
	    id: string;
	    title: string;
	    database: string;
	    connectionId: string;
	    queryText: string;
	    txOpen: boolean;
	    active: boolean;
	    savedId: number;
	
	    static createFrom(source: any = {}) {
	        return new Tab(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.title = source["title"];
	        this.database = source["database"];
	        this.connectionId = source["connectionId"];
	        this.queryText = source["queryText"];
	        this.txOpen = source["txOpen"];
	        this.active = source["active"];
	        this.savedId = source["savedId"];
	    }
	}

}

export namespace query {
	
	export class ApplyFailed {
	    index: number;
	    code: string;
	    message: string;
	    detail?: string;
	
	    static createFrom(source: any = {}) {
	        return new ApplyFailed(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.index = source["index"];
	        this.code = source["code"];
	        this.message = source["message"];
	        this.detail = source["detail"];
	    }
	}
	export class ApplyResult {
	    applied: boolean;
	    updated: number;
	    deleted: number;
	    inserted: number;
	    added?: string[];
	    failed?: ApplyFailed;
	    durationMs: number;
	
	    static createFrom(source: any = {}) {
	        return new ApplyResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.applied = source["applied"];
	        this.updated = source["updated"];
	        this.deleted = source["deleted"];
	        this.inserted = source["inserted"];
	        this.added = source["added"];
	        this.failed = this.convertValues(source["failed"], ApplyFailed);
	        this.durationMs = source["durationMs"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class CellChange {
	    column: number;
	    value?: string;
	
	    static createFrom(source: any = {}) {
	        return new CellChange(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.column = source["column"];
	        this.value = source["value"];
	    }
	}
	export class Change {
	    resultId: string;
	    row: number;
	    kind: string;
	    set?: CellChange[];
	
	    static createFrom(source: any = {}) {
	        return new Change(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.resultId = source["resultId"];
	        this.row = source["row"];
	        this.kind = source["kind"];
	        this.set = this.convertValues(source["set"], CellChange);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ChangeSet {
	    changes: Change[];
	
	    static createFrom(source: any = {}) {
	        return new ChangeSet(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.changes = this.convertValues(source["changes"], Change);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Column {
	    tableOid: number;
	    name: string;
	    typeOid: number;
	    typeName: string;
	
	    static createFrom(source: any = {}) {
	        return new Column(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.tableOid = source["tableOid"];
	        this.name = source["name"];
	        this.typeOid = source["typeOid"];
	        this.typeName = source["typeName"];
	    }
	}
	export class Copied {
	    text: string;
	    rows: number;
	    cut: number;
	
	    static createFrom(source: any = {}) {
	        return new Copied(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.text = source["text"];
	        this.rows = source["rows"];
	        this.cut = source["cut"];
	    }
	}
	export class EditColumn {
	    attnum: number;
	    key: boolean;
	    editable: boolean;
	    reason?: string;
	    notNull: boolean;
	    insertable: boolean;
	    insertReason?: string;
	    default?: string;
	
	    static createFrom(source: any = {}) {
	        return new EditColumn(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.attnum = source["attnum"];
	        this.key = source["key"];
	        this.editable = source["editable"];
	        this.reason = source["reason"];
	        this.notNull = source["notNull"];
	        this.insertable = source["insertable"];
	        this.insertReason = source["insertReason"];
	        this.default = source["default"];
	    }
	}
	export class Edit {
	    reason?: string;
	    table: string;
	    canDelete: boolean;
	    canInsert: boolean;
	    columns: EditColumn[];
	
	    static createFrom(source: any = {}) {
	        return new Edit(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.reason = source["reason"];
	        this.table = source["table"];
	        this.canDelete = source["canDelete"];
	        this.canInsert = source["canInsert"];
	        this.columns = this.convertValues(source["columns"], EditColumn);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class ExplainRequest {
	    sql: string;
	    analyze: boolean;
	    confirmed: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ExplainRequest(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sql = source["sql"];
	        this.analyze = source["analyze"];
	        this.confirmed = source["confirmed"];
	    }
	}
	export class Span {
	    from: number;
	    to: number;
	
	    static createFrom(source: any = {}) {
	        return new Span(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.from = source["from"];
	        this.to = source["to"];
	    }
	}
	export class ExportSpec {
	    resultId: string;
	    format: string;
	    table: string;
	    column: number;
	    desc: boolean;
	    spans: Span[];
	    allRows: boolean;
	    header: boolean;
	    nullWord: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ExportSpec(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.resultId = source["resultId"];
	        this.format = source["format"];
	        this.table = source["table"];
	        this.column = source["column"];
	        this.desc = source["desc"];
	        this.spans = this.convertValues(source["spans"], Span);
	        this.allRows = source["allRows"];
	        this.header = source["header"];
	        this.nullWord = source["nullWord"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Match {
	    row: number;
	    column: number;
	
	    static createFrom(source: any = {}) {
	        return new Match(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.row = source["row"];
	        this.column = source["column"];
	    }
	}
	export class Found {
	    matches: Match[];
	    more: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Found(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.matches = this.convertValues(source["matches"], Match);
	        this.more = source["more"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class LinkedTable {
	    table: string;
	    action: string;
	    rows?: number;
	    more?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new LinkedTable(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.table = source["table"];
	        this.action = source["action"];
	        this.rows = source["rows"];
	        this.more = source["more"];
	    }
	}
	
	export class Notice {
	    severity: string;
	    code: string;
	    message: string;
	    detail?: string;
	    hint?: string;
	
	    static createFrom(source: any = {}) {
	        return new Notice(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.severity = source["severity"];
	        this.code = source["code"];
	        this.message = source["message"];
	        this.detail = source["detail"];
	        this.hint = source["hint"];
	    }
	}
	export class Page {
	    rows: any[][];
	    offset: number;
	    total: number;
	    rowIds: number[];
	
	    static createFrom(source: any = {}) {
	        return new Page(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.rows = source["rows"];
	        this.offset = source["offset"];
	        this.total = source["total"];
	        this.rowIds = source["rowIds"];
	    }
	}
	export class StatementError {
	    code: string;
	    sqlState: string;
	    message: string;
	    detail?: string;
	    hint?: string;
	    position: number;
	
	    static createFrom(source: any = {}) {
	        return new StatementError(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.code = source["code"];
	        this.sqlState = source["sqlState"];
	        this.message = source["message"];
	        this.detail = source["detail"];
	        this.hint = source["hint"];
	        this.position = source["position"];
	    }
	}
	export class PlanNode {
	    depth: number;
	    parent: number;
	    title: string;
	    relation?: string;
	    filter?: string;
	    sortKey?: string;
	    sortMethod?: string;
	    cost: number;
	    planRows: number;
	    rows: number;
	    removed: number;
	    loops: number;
	    totalMs: number;
	    selfMs: number;
	    slowest: boolean;
	
	    static createFrom(source: any = {}) {
	        return new PlanNode(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.depth = source["depth"];
	        this.parent = source["parent"];
	        this.title = source["title"];
	        this.relation = source["relation"];
	        this.filter = source["filter"];
	        this.sortKey = source["sortKey"];
	        this.sortMethod = source["sortMethod"];
	        this.cost = source["cost"];
	        this.planRows = source["planRows"];
	        this.rows = source["rows"];
	        this.removed = source["removed"];
	        this.loops = source["loops"];
	        this.totalMs = source["totalMs"];
	        this.selfMs = source["selfMs"];
	        this.slowest = source["slowest"];
	    }
	}
	export class Plan {
	    nodes: PlanNode[];
	    analyzed: boolean;
	    planningMs: number;
	    executionMs: number;
	    triggerMs: number;
	    json: string;
	    error?: StatementError;
	
	    static createFrom(source: any = {}) {
	        return new Plan(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.nodes = this.convertValues(source["nodes"], PlanNode);
	        this.analyzed = source["analyzed"];
	        this.planningMs = source["planningMs"];
	        this.executionMs = source["executionMs"];
	        this.triggerMs = source["triggerMs"];
	        this.json = source["json"];
	        this.error = this.convertValues(source["error"], StatementError);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class Request {
	    sql: string;
	    policy: string;
	    confirmed: boolean;
	    unrecorded?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Request(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sql = source["sql"];
	        this.policy = source["policy"];
	        this.confirmed = source["confirmed"];
	        this.unrecorded = source["unrecorded"];
	    }
	}
	export class ResultSet {
	    id: string;
	    columns: Column[];
	    rows: any[][];
	    rowCount: number;
	    truncated: boolean;
	    truncatedBy?: string;
	    edit?: Edit;
	    rerunnable: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ResultSet(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.columns = this.convertValues(source["columns"], Column);
	        this.rows = source["rows"];
	        this.rowCount = source["rowCount"];
	        this.truncated = source["truncated"];
	        this.truncatedBy = source["truncatedBy"];
	        this.edit = this.convertValues(source["edit"], Edit);
	        this.rerunnable = source["rerunnable"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class StatementResult {
	    index: number;
	    start: number;
	    end: number;
	    command: string;
	    rowsAffected: number;
	    durationMs: number;
	    set?: ResultSet;
	    error?: StatementError;
	    notices?: Notice[];
	    txBegan?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new StatementResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.index = source["index"];
	        this.start = source["start"];
	        this.end = source["end"];
	        this.command = source["command"];
	        this.rowsAffected = source["rowsAffected"];
	        this.durationMs = source["durationMs"];
	        this.set = this.convertValues(source["set"], ResultSet);
	        this.error = this.convertValues(source["error"], StatementError);
	        this.notices = this.convertValues(source["notices"], Notice);
	        this.txBegan = source["txBegan"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class Result {
	    statements: StatementResult[];
	    skipped: number;
	    txStatus: string;
	    durationMs: number;
	    schemaChanged: boolean;
	    txStatements: number;
	    txStartedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new Result(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.statements = this.convertValues(source["statements"], StatementResult);
	        this.skipped = source["skipped"];
	        this.txStatus = source["txStatus"];
	        this.durationMs = source["durationMs"];
	        this.schemaChanged = source["schemaChanged"];
	        this.txStatements = source["txStatements"];
	        this.txStartedAt = source["txStartedAt"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class ReviewCell {
	    column: string;
	    before?: string;
	    after?: string;
	
	    static createFrom(source: any = {}) {
	        return new ReviewCell(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.column = source["column"];
	        this.before = source["before"];
	        this.after = source["after"];
	    }
	}
	export class ReviewChange {
	    index: number;
	    kind: string;
	    table: string;
	    key: ReviewCell[];
	    cells: ReviewCell[];
	
	    static createFrom(source: any = {}) {
	        return new ReviewChange(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.index = source["index"];
	        this.kind = source["kind"];
	        this.table = source["table"];
	        this.key = this.convertValues(source["key"], ReviewCell);
	        this.cells = this.convertValues(source["cells"], ReviewCell);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ReviewTable {
	    table: string;
	    updates: number;
	    deletes: number;
	    inserts: number;
	
	    static createFrom(source: any = {}) {
	        return new ReviewTable(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.table = source["table"];
	        this.updates = source["updates"];
	        this.deletes = source["deletes"];
	        this.inserts = source["inserts"];
	    }
	}
	export class Review {
	    tables: ReviewTable[];
	    changes: ReviewChange[];
	    sql: string;
	    linked?: LinkedTable[];
	    linkedUnknown?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Review(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.tables = this.convertValues(source["tables"], ReviewTable);
	        this.changes = this.convertValues(source["changes"], ReviewChange);
	        this.sql = source["sql"];
	        this.linked = this.convertValues(source["linked"], LinkedTable);
	        this.linkedUnknown = source["linkedUnknown"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	
	
	
	export class Statement {
	    sql: string;
	    start: number;
	    end: number;
	
	    static createFrom(source: any = {}) {
	        return new Statement(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sql = source["sql"];
	        this.start = source["start"];
	        this.end = source["end"];
	    }
	}
	

}

export namespace schema {
	
	export class Column {
	    name: string;
	    type: string;
	    notNull: boolean;
	    default?: string;
	    identity?: string;
	    generated?: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Column(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.type = source["type"];
	        this.notNull = source["notNull"];
	        this.default = source["default"];
	        this.identity = source["identity"];
	        this.generated = source["generated"];
	    }
	}
	export class Constraint {
	    name: string;
	    kind: string;
	    columns: string[];
	    refSchema?: string;
	    refTable?: string;
	    refColumns?: string[];
	
	    static createFrom(source: any = {}) {
	        return new Constraint(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.kind = source["kind"];
	        this.columns = source["columns"];
	        this.refSchema = source["refSchema"];
	        this.refTable = source["refTable"];
	        this.refColumns = source["refColumns"];
	    }
	}
	export class NamedDefinition {
	    name: string;
	    definition: string;
	
	    static createFrom(source: any = {}) {
	        return new NamedDefinition(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.definition = source["definition"];
	    }
	}
	export class Definitions {
	    definition?: string;
	    constraints: NamedDefinition[];
	    indexes: NamedDefinition[];
	
	    static createFrom(source: any = {}) {
	        return new Definitions(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.definition = source["definition"];
	        this.constraints = this.convertValues(source["constraints"], NamedDefinition);
	        this.indexes = this.convertValues(source["indexes"], NamedDefinition);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class ForeignKey {
	    name: string;
	    fromSchema: string;
	    fromTable: string;
	    fromColumns: string[];
	    toSchema: string;
	    toTable: string;
	    toColumns: string[];
	    onDelete: string;
	    indexed: boolean;
	    inherited: boolean;
	
	    static createFrom(source: any = {}) {
	        return new ForeignKey(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.fromSchema = source["fromSchema"];
	        this.fromTable = source["fromTable"];
	        this.fromColumns = source["fromColumns"];
	        this.toSchema = source["toSchema"];
	        this.toTable = source["toTable"];
	        this.toColumns = source["toColumns"];
	        this.onDelete = source["onDelete"];
	        this.indexed = source["indexed"];
	        this.inherited = source["inherited"];
	    }
	}
	
	export class Relation {
	    oid: number;
	    name: string;
	    kind: string;
	    parentSchema?: string;
	    parent?: string;
	    rows?: number;
	    canSelect: boolean;
	    columns: Column[];
	    constraints: Constraint[];
	
	    static createFrom(source: any = {}) {
	        return new Relation(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.oid = source["oid"];
	        this.name = source["name"];
	        this.kind = source["kind"];
	        this.parentSchema = source["parentSchema"];
	        this.parent = source["parent"];
	        this.rows = source["rows"];
	        this.canSelect = source["canSelect"];
	        this.columns = this.convertValues(source["columns"], Column);
	        this.constraints = this.convertValues(source["constraints"], Constraint);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class SchemaObject {
	    name: string;
	    kind: string;
	    args?: string[];
	
	    static createFrom(source: any = {}) {
	        return new SchemaObject(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.kind = source["kind"];
	        this.args = source["args"];
	    }
	}
	export class Schema {
	    name: string;
	    system: boolean;
	    relations: Relation[];
	    objects: SchemaObject[];
	
	    static createFrom(source: any = {}) {
	        return new Schema(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.system = source["system"];
	        this.relations = this.convertValues(source["relations"], Relation);
	        this.objects = this.convertValues(source["objects"], SchemaObject);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	
	export class Snapshot {
	    database: string;
	    // Go type: time
	    readAt: any;
	    schemas: Schema[];
	    foreignKeys: ForeignKey[];
	
	    static createFrom(source: any = {}) {
	        return new Snapshot(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.database = source["database"];
	        this.readAt = this.convertValues(source["readAt"], null);
	        this.schemas = this.convertValues(source["schemas"], Schema);
	        this.foreignKeys = this.convertValues(source["foreignKeys"], ForeignKey);
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}

}

export namespace store {
	
	export class SavedQuery {
	    id: number;
	    connectionId: string;
	    name: string;
	    sql: string;
	    savedAt: number;
	
	    static createFrom(source: any = {}) {
	        return new SavedQuery(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.connectionId = source["connectionId"];
	        this.name = source["name"];
	        this.sql = source["sql"];
	        this.savedAt = source["savedAt"];
	    }
	}
	export class DeletedQuery {
	    query: SavedQuery;
	    origin: string;
	    createdAt: string;
	    updatedAt: string;
	
	    static createFrom(source: any = {}) {
	        return new DeletedQuery(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.query = this.convertValues(source["query"], SavedQuery);
	        this.origin = source["origin"];
	        this.createdAt = source["createdAt"];
	        this.updatedAt = source["updatedAt"];
	    }
	
		convertValues(a: any, classs: any, asMap: boolean = false): any {
		    if (!a) {
		        return a;
		    }
		    if (a.slice && a.map) {
		        return (a as any[]).map(elem => this.convertValues(elem, classs));
		    } else if ("object" === typeof a) {
		        if (asMap) {
		            for (const key of Object.keys(a)) {
		                a[key] = new classs(a[key]);
		            }
		            return a;
		        }
		        return new classs(a);
		    }
		    return a;
		}
	}
	export class HistoryEntry {
	    id: number;
	    connectionId: string;
	    database: string;
	    sql: string;
	    startedAt: number;
	    durationMs: number;
	    rows: number;
	    error: string;
	
	    static createFrom(source: any = {}) {
	        return new HistoryEntry(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.id = source["id"];
	        this.connectionId = source["connectionId"];
	        this.database = source["database"];
	        this.sql = source["sql"];
	        this.startedAt = source["startedAt"];
	        this.durationMs = source["durationMs"];
	        this.rows = source["rows"];
	        this.error = source["error"];
	    }
	}

}

export namespace tableaction {
	
	export class Result {
	    done: boolean;
	    dependents: string[];
	    message: string;
	
	    static createFrom(source: any = {}) {
	        return new Result(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.done = source["done"];
	        this.dependents = source["dependents"];
	        this.message = source["message"];
	    }
	}
	export class Spec {
	    connectionUuid: string;
	    database: string;
	    action: string;
	    oid: number;
	    kind: string;
	    schema: string;
	    name: string;
	    newName: string;
	    dependents: string[];
	    confirmed: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Spec(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.connectionUuid = source["connectionUuid"];
	        this.database = source["database"];
	        this.action = source["action"];
	        this.oid = source["oid"];
	        this.kind = source["kind"];
	        this.schema = source["schema"];
	        this.name = source["name"];
	        this.newName = source["newName"];
	        this.dependents = source["dependents"];
	        this.confirmed = source["confirmed"];
	    }
	}

}

