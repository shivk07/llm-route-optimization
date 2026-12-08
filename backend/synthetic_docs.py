"""
Three synthetic freight-document scenarios with realistic noise.

Each scenario returns:
  text       : the raw document as a single string (what the LLM sees)
  stop_ids   : the geography.py stop IDs the load visits
  scenario   : short tag used for display
"""

from __future__ import annotations


SCENARIOS = {}


SCENARIOS["pharma_cold_chain"] = {
    "scenario": "pharma_cold_chain",
    "title": "Pharma Cold-Chain Distribution - Load Tender #LT-20260420-117",
    "stop_ids": ["DEPOT", "PHARM_OAKPARK", "PHARM_NAPER", "PHARM_SCHAUM", "PHARM_TINLEY"],
    "text": """\
LOAD TENDER - MediCold Logistics, Inc.
Tender #: LT-20260420-117     Carrier: Heartland Temp-Controlled Freight
Shipper: NorthStar Pharma Distribution      Origin: Chicago Freight Hub (Bedford Park)

Commodity: Temperature-sensitive pharmaceutical products (Rx, Sch III-V).
Set temperature: 2C to 8C (36-46F). Maximum excursion above 8C: 15 minutes
cumulative over the life of the load. Continuous monitoring every 60 seconds via
Sensitech TT4 logger (device ID on BOL). Any excursion >30 min = load
condemnation; full product value recoverable from carrier per MSA 4.2.

KEEP FROM FREEZING: Do not allow product to fall below 2C at any time. Use
heated reefer if ambient drops below 20F during transit.

STOPS / DELIVERIES:
  1. Oak Park Hospital Pharmacy (PHARM_OAKPARK)
     MABD: 04/21/2026 by 10:00 CT. Dock #4, dock height 48".
     Appt required, call 24hr ahead (708-555-0141).
     Load: 2 pallets / 32 cuft / 1,850 lb (vaccines + specialty meds).
  2. Naperville Regional Pharmacy (PHARM_NAPER)
     MABD: 04/21/2026 by 14:00 CT. Receiving 09:00-15:00 M-F.
     Load: 3 pallets / 45 cuft / 2,700 lb (Rx replenishment).
  3. Schaumburg Specialty Pharmacy (PHARM_SCHAUM)
     MABD: 04/21/2026 by 16:30 CT. Inside delivery to back cooler.
     Load: 2 pallets / 30 cuft / 2,100 lb (specialty cold-chain).
  4. Tinley Park Clinic Pharmacy (PHARM_TINLEY)
     MABD: 04/21/2026 by 18:00 CT. Liftgate NOT required (raised dock).
     Load: 1 pallet / 18 cuft / 950 lb (clinic order).

Driver Requirements: HDQ HOS clean, Hazmat endorsement not required, must have
pharmaceutical-handling certification current within 12 months. ELD required
per 49 CFR Part 395. Driver must present T&H logger reading at each stop.

Chargebacks (per MediCold Carrier Agreement v3.1):
  - Late delivery (past MABD): $250 per hour, max $2,000/stop
  - Temperature excursion >8C: full product value (est. $185,000 this load)
  - Missed appointment: $500 + reschedule fees
  - Early arrival >2hr: load refusal, redelivery at carrier cost

Load Value: $185,000 USD. Total weight: 18,400 lbs. Equipment: 53' reefer,
continuous air circulation, data logger required.
""",
}


SCENARIOS["retail_replenishment"] = {
    "scenario": "retail_replenishment",
    "title": "Retail Replenishment - MegaMart Load Tender 204 #8821443",
    "stop_ids": ["DEPOT", "DC_BOLING", "DC_JOLIET", "DC_AURORA",
                 "RETAIL_OAK", "RETAIL_EVAN"],
    "text": """\
EDI 204 Motor Carrier Load Tender (printout, for reference)
Tender #: 8821443    Retailer: MegaMart Corp    Shipper: BrandCo Consumer Goods

Pickup: Chicago Freight Hub (Bedford Park), 04/20/2026 14:00 CT.

DELIVERY SCHEDULE:
  Stop 1: MegaMart DC Bolingbrook (DC_BOLING)
          MABD 04/21 by 07:00. Dock appt: 06:30-07:30. MegaMart OTIF compliance
          required; failure = OTIF chargeback per Supplier Agreement Exhibit 4.
          Chargeback rate: 3% of invoice for late, 5% for wrong-quantity.
          Load: 5 pallets / 620 cuft / 9,400 lb (mixed HBA + consumables).
  Stop 2: PriceRite DC Joliet (DC_JOLIET)
          Must arrive by 0900 04/21/26. Dock 12, receiving 07:00-15:00.
          Load: 6 pallets / 700 cuft / 10,200 lb (grocery dry).
  Stop 3: StockCo DC Aurora (DC_AURORA)
          MABD 4/21/26, window 10:00-12:00. LUMPER REQUIRED - $185 cash or
          Comdata at dock. Lumper phone: 630-555-2290, budget ~45 min wait.
          Load: 8 pallets / 950 cuft / 13,800 lb (general merchandise, bulky).
  Stop 4: Oakbrook Retail Plaza (RETAIL_OAK)
          MABD 4/21 by 2pm. LIFTGATE REQUIRED (ground-level loading only, no
          dock). Inside delivery to sales floor. Sort & segregate required by
          SKU per receiver spec sheet. Add 30 min dwell.
          Load: 3 pallets / 340 cuft / 4,100 lb (apparel + hardgoods).
  Stop 5: Evanston Urban Store (RETAIL_EVAN)
          MABD 4/21/26 by 16:00. ATTN: 53' trailers cannot make turn onto
          Maple Ave - must use 26' box truck or smaller. Evanston urban
          delivery curfew 22:00-06:00 (no trucks in residential zone).
          Liftgate required, inside delivery.
          Load: 2 pallets / 240 cuft / 3,700 lb (urban-store replenishment).

Driver Notes: HOS remaining must be >=10hr at start. ELD required. Driver
should call MegaMart DC 30min out. Note MegaMart's OTIF program docks suppliers
for late deliveries even when carrier delay is the cause.

Equipment: Dry van OK for DC stops but RETAIL_EVAN requires smaller vehicle.
Consider split: 53' for DCs, 26' box for Evanston. Total weight 41,200 lbs.
""",
}


SCENARIOS["hazmat_distribution"] = {
    "scenario": "hazmat_distribution",
    "title": "Hazmat Industrial Distribution - BOL #BL-88204",
    "stop_ids": ["DEPOT", "IND_GARY", "IND_CICERO"],
    "text": """\
BILL OF LADING - BL-88204
Shipper: Midwest Industrial Chemicals, LLC
Carrier: HazLine Transport Inc. (Hazmat Certified)

HAZMAT CLASSIFICATION:
  UN1824, Sodium Hydroxide Solution, Class 8 (Corrosive), PG II
  UN1993, Flammable Liquid N.O.S., Class 3, PG II
  Total hazmat weight: 22,400 lb. Placards required: CORROSIVE, FLAMMABLE.

ROUTING RESTRICTIONS (49 CFR 397.67 and local):
  - PROHIBITED: I-90/94 Kennedy Expressway through downtown Chicago Loop
  - PROHIBITED: All City of Chicago tunnels (Kennedy/Dan Ryan tunnel sections)
  - PROHIBITED: Residential zones within City of Chicago
  - AVOID: All stops flagged hazmat_prohibited in routing system

DELIVERIES:
  1. Gary Industrial - Steel Plant (IND_GARY)
     Delivery window: 04/21/2026 08:00-16:00. No MABD hard deadline but
     penalty applies after 16:00 ($150/hr demurrage).
     Dock 7 for corrosives, Dock 3 for flammables (two-stop drop at same site).
     Load: 6 pallets / 560 cuft / 14,800 lb (UN1824 sodium hydroxide drums).
  2. Cicero Chemical Facility (IND_CICERO)
     MABD: 04/22/2026 by 12:00 CT. 24hr notice required.
     Load: 4 pallets / 380 cuft / 7,600 lb (UN1993 flammable liquid drums).

DRIVER REQUIREMENTS:
  Hazmat endorsement (CDL-H) current within 3 years, security background
  check per 49 CFR 1572, safety training current within 12 months.
  HOS compliance mandatory - no exemptions for hazmat loads.
  GVW per vehicle may not exceed 80,000 lb including hazmat load.

EQUIPMENT: Hazmat-certified tractor-trailer, placard holders, emergency
response information kit per 49 CFR 172.600 subpart G, spill containment.

Empty miles note: Plan a clean lane out of Gary avoiding backtracking through
Cicero area. Do not repeat zone visits - empty mileage review enforced.
""",
}


def list_scenarios():
    return [{"id": k, "title": v["title"], "scenario": v["scenario"]}
            for k, v in SCENARIOS.items()]


def get_scenario(scenario_id):
    return SCENARIOS.get(scenario_id)
