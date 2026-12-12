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
	
	export class QueryResult {
	    columns: string[];
	    rows: any[][];
	
	    static createFrom(source: any = {}) {
	        return new QueryResult(source);
	    }
	
	    constructor(source: any = {}) {
	        if ('string' === typeof source) source = JSON.parse(source);
	        this.columns = source["columns"];
	        this.rows = source["rows"];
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

