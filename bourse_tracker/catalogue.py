"""Catalogue d'instruments suivis, classés par catégorie.

L'identifiant d'un instrument est son symbole Yahoo Finance (compatible avec la CLI).
``symbols`` donne son symbole chez chaque autre source : c'est ce qui permet de
récupérer le même actif auprès de plusieurs fournisseurs et de croiser les données.
"""

from __future__ import annotations

from dataclasses import dataclass, field


@dataclass(frozen=True)
class Instrument:
    id: str
    name: str
    category: str
    currency: str
    symbols: dict[str, str] = field(default_factory=dict)
    note: str = ""

    def symbol(self, source: str) -> str | None:
        if source == "yahoo":
            return self.symbols.get("yahoo", self.id)
        return self.symbols.get(source)

    def to_dict(self) -> dict:
        return {"id": self.id, "name": self.name, "category": self.category, "currency": self.currency,
                "sources": ["yahoo", *self.symbols], "note": self.note}


def _us_stock(ticker: str, name: str, category: str = "Actions US") -> Instrument:
    return Instrument(ticker, name, category, "USD", {"alphavantage": ticker, "twelvedata": ticker})


CHIPS = "Semi-conducteurs et IA"


def _eu_stock(ticker: str, name: str, currency: str = "EUR") -> Instrument:
    return Instrument(ticker, name, "Actions Europe", currency)


_KRAKEN_BASE = {"BTC": "XBT", "DOGE": "XDG"}


def _crypto(base: str, name: str) -> Instrument:
    return Instrument(f"{base}-USD", name, "Cryptomonnaies", "USD", {
        "coinbase": f"{base}-USD",
        "kraken": f"{_KRAKEN_BASE.get(base, base)}USD",
        "bitstamp": f"{base.lower()}usd",
        "twelvedata": f"{base}/USD",
    })


FUTURES_NOTE = "Yahoo fournit le contrat à terme, FRED et Alpha Vantage le prix au comptant : de petits écarts sont normaux."

INSTRUMENTS: list[Instrument] = [
    # Actions US
    _us_stock("AAPL", "Apple"),
    _us_stock("MSFT", "Microsoft"),
    _us_stock("AMZN", "Amazon"),
    _us_stock("GOOGL", "Alphabet (Google)"),
    _us_stock("META", "Meta Platforms"),
    _us_stock("TSLA", "Tesla"),
    _us_stock("JPM", "JPMorgan Chase"),
    _us_stock("KO", "Coca-Cola"),
    _us_stock("XOM", "ExxonMobil"),
    # Semi-conducteurs et intelligence artificielle
    _us_stock("NVDA", "Nvidia", CHIPS),
    _us_stock("AMD", "AMD", CHIPS),
    _us_stock("AVGO", "Broadcom", CHIPS),
    _us_stock("TSM", "TSMC (ADR)", CHIPS),
    _us_stock("ARM", "Arm Holdings", CHIPS),
    _us_stock("MU", "Micron Technology", CHIPS),
    _us_stock("INTC", "Intel", CHIPS),
    _us_stock("QCOM", "Qualcomm", CHIPS),
    _us_stock("SMCI", "Super Micro Computer", CHIPS),
    _us_stock("PLTR", "Palantir", CHIPS),
    _us_stock("ASML", "ASML (Nasdaq)", CHIPS),
    _us_stock("SMH", "ETF VanEck Semiconductor", CHIPS),
    _us_stock("SOXX", "ETF iShares Semiconductor", CHIPS),
    # Actions Europe
    _eu_stock("MC.PA", "LVMH"),
    _eu_stock("TTE.PA", "TotalEnergies"),
    _eu_stock("AIR.PA", "Airbus"),
    _eu_stock("BNP.PA", "BNP Paribas"),
    _eu_stock("OR.PA", "L'Oréal"),
    _eu_stock("SAN.PA", "Sanofi"),
    _eu_stock("ASML.AS", "ASML"),
    _eu_stock("SAP.DE", "SAP"),
    _eu_stock("NESN.SW", "Nestlé", "CHF"),
    # Indices
    Instrument("^FCHI", "CAC 40", "Indices", "EUR"),
    Instrument("^STOXX50E", "Euro Stoxx 50", "Indices", "EUR"),
    Instrument("^GSPC", "S&P 500", "Indices", "USD", {"fred": "SP500"}),
    Instrument("^IXIC", "Nasdaq Composite", "Indices", "USD", {"fred": "NASDAQCOM"}),
    Instrument("^DJI", "Dow Jones", "Indices", "USD", {"fred": "DJIA"}),
    Instrument("^N225", "Nikkei 225", "Indices", "JPY", {"fred": "NIKKEI225"}),
    # Matières premières
    Instrument("CL=F", "Pétrole WTI", "Matières premières", "USD",
               {"fred": "DCOILWTICO", "alphavantage": "COMMODITY:WTI"}, FUTURES_NOTE),
    Instrument("BZ=F", "Pétrole Brent", "Matières premières", "USD",
               {"fred": "DCOILBRENTEU", "alphavantage": "COMMODITY:BRENT"}, FUTURES_NOTE),
    Instrument("NG=F", "Gaz naturel", "Matières premières", "USD",
               {"fred": "DHHNGSP", "alphavantage": "COMMODITY:NATURAL_GAS"}, FUTURES_NOTE),
    Instrument("GC=F", "Or", "Matières premières", "USD", {"twelvedata": "XAU/USD"}, FUTURES_NOTE),
    Instrument("SI=F", "Argent", "Matières premières", "USD", {"twelvedata": "XAG/USD"}, FUTURES_NOTE),
    Instrument("PL=F", "Platine", "Matières premières", "USD"),
    Instrument("HG=F", "Cuivre", "Matières premières", "USD"),
    Instrument("ZW=F", "Blé", "Matières premières", "USD"),
    Instrument("ZC=F", "Maïs", "Matières premières", "USD"),
    Instrument("KC=F", "Café", "Matières premières", "USD"),
    Instrument("CC=F", "Cacao", "Matières premières", "USD"),
    # Cryptomonnaies
    _crypto("BTC", "Bitcoin"),
    _crypto("ETH", "Ethereum"),
    _crypto("SOL", "Solana"),
    _crypto("XRP", "XRP"),
    _crypto("ADA", "Cardano"),
    _crypto("DOGE", "Dogecoin"),
    # Devises
    Instrument("EURUSD=X", "Euro / Dollar US", "Devises", "USD",
               {"fred": "DEXUSEU", "twelvedata": "EUR/USD", "alphavantage": "FX:EUR/USD"}),
    Instrument("GBPUSD=X", "Livre sterling / Dollar US", "Devises", "USD",
               {"fred": "DEXUSUK", "twelvedata": "GBP/USD", "alphavantage": "FX:GBP/USD"}),
    Instrument("USDJPY=X", "Dollar US / Yen", "Devises", "JPY",
               {"fred": "DEXJPUS", "twelvedata": "USD/JPY", "alphavantage": "FX:USD/JPY"}),
    Instrument("USDCHF=X", "Dollar US / Franc suisse", "Devises", "CHF",
               {"fred": "DEXSZUS", "twelvedata": "USD/CHF", "alphavantage": "FX:USD/CHF"}),
]

CATEGORIES = list(dict.fromkeys(i.category for i in INSTRUMENTS))
_BY_ID = {i.id: i for i in INSTRUMENTS}


def get(ticker: str) -> Instrument | None:
    """Instrument du catalogue correspondant à ce ticker, ou None s'il n'y figure pas."""
    return _BY_ID.get(ticker.upper())


def search(query: str, limit: int = 20) -> list[Instrument]:
    """Recherche par symbole ou par nom, sans tenir compte de la casse."""
    q = query.strip().lower()
    if not q:
        return []
    starts = [i for i in INSTRUMENTS if i.id.lower().startswith(q) or i.name.lower().startswith(q)]
    contains = [i for i in INSTRUMENTS if i not in starts and (q in i.id.lower() or q in i.name.lower())]
    return (starts + contains)[:limit]
