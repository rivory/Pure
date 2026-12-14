package model

// Tab is a query tab as it is kept from one run of the application to the next.
type Tab struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	// Database is the one the tab runs on; empty is the connection's own.
	Database string `json:"database"`
	// ConnectionID is the connection the tab last ran on, empty before that.
	ConnectionID string `json:"connectionId"`
	QueryText    string `json:"queryText"`
	// TxOpen: a transaction was open when the tab was saved. It does not
	// survive the application, so the user is told.
	TxOpen bool `json:"txOpen"`
	Active bool `json:"active"`
	// SavedID is the saved query the tab came from, 0 for none.
	SavedID int64 `json:"savedId"`
}
