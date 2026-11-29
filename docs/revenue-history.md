<!-- coderabbit-ai-generated:v1 -->

# Daily revenue history

Revenue Overview can display optional daily history supplied in the existing POS snapshot under `totals.dailyRevenue`. Each entry is an object with a unique local business date in `YYYY-MM-DD` format and a non-negative numeric `revenue` in rupees. Optional non-negative numeric `gamingRevenue` and `foodRevenue` fields provide the breakdown. The server already preserves the `totals` object; no new endpoint is required.

The POS should send actual daily totals, including explicit zero values for known zero-revenue days. Missing dates remain gaps. The chart shows only dates reported for every selected store. If a series is missing, invalid, or has duplicate dates, the dashboard shows the empty state. The 1M view covers the current calendar month; 7D covers today and the preceding six days, and longer selections cover rolling calendar periods. The existing month-to-date POS total remains the main 1M figure when available; otherwise the figure is the sum of the displayed recorded days. Breakdown sums include only displayed days and appear only when the corresponding values are available for every displayed day. When history is unavailable, the breakdown is explicitly labeled Today and uses the existing today sales and food totals.
