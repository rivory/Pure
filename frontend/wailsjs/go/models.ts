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
	    }
	}
	export class Database {
	    Name: string;
	    Tables: string[];
	
	    static createFrom(source: any = {}) {
	        return new Database(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.Name = source["Name"];
	        this.Tables = source["Tables"];
	    }
	}

}

export namespace query {
	
	export class Column {
	    name: string;
	    typeOid: number;
	    typeName: string;
	
	    static createFrom(source: any = {}) {
	        return new Column(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.typeOid = source["typeOid"];
	        this.typeName = source["typeName"];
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
	
	    static createFrom(source: any = {}) {
	        return new Page(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.rows = source["rows"];
	        this.offset = source["offset"];
	        this.total = source["total"];
	    }
	}
	export class Request {
	    sql: string;
	    policy: string;
	    confirmed: boolean;
	
	    static createFrom(source: any = {}) {
	        return new Request(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.sql = source["sql"];
	        this.policy = source["policy"];
	        this.confirmed = source["confirmed"];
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
	export class ResultSet {
	    id: string;
	    columns: Column[];
	    rows: any[][];
	    rowCount: number;
	    truncated: boolean;
	    truncatedBy?: string;
	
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
	
	    static createFrom(source: any = {}) {
	        return new Result(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.statements = this.convertValues(source["statements"], StatementResult);
	        this.skipped = source["skipped"];
	        this.txStatus = source["txStatus"];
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
	
	

}

export namespace schema {
	
	export class TableInfo {
	    name: string;
	    columns: string[];
	
	    static createFrom(source: any = {}) {
	        return new TableInfo(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.name = source["name"];
	        this.columns = source["columns"];
	    }
	}

}

