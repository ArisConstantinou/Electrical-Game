import assert from 'node:assert/strict'
import {daysInMonth,firstOfMonth,inPeriod,localDay,moveDay,restoreDates,validDay} from '../remake/work-dates'

export function workDateCases(){
  assert.equal(localDay(new Date(2026,0,1,0,1)),'2026-01-01')
  assert.equal(localDay(new Date(2026,11,31,23,59)),'2026-12-31')
  const sunday='2027-01-03'
  assert.ok(inPeriod('2026-12-28','week',sunday))
  assert.ok(inPeriod(sunday,'week','2026-12-28'))
  assert.ok(!inPeriod('2026-12-27','week',sunday))
  assert.ok(!inPeriod(sunday,'week','2027-01-04'))
  assert.ok(inPeriod(sunday,'today',sunday))
  assert.ok(!inPeriod('2027-01-02','today',sunday))
  assert.ok(inPeriod('2027-01-31','month',sunday))
  assert.ok(!inPeriod('2026-01-03','month',sunday))
  assert.ok(!inPeriod('2027-02-01','month',sunday))
  assert.equal(firstOfMonth('2026-12-31',1),'2027-01-01')
  assert.equal(firstOfMonth('2024-03-31',-1),'2024-02-01')
  assert.equal(daysInMonth('2024-02-01'),29)
  assert.equal(daysInMonth('2100-02-01'),28)
  assert.equal(moveDay('2024-02-28',1),'2024-02-29')
  assert.equal(moveDay('2024-02-29',1),'2024-03-01')
  assert.equal(moveDay('2026-03-29',1),'2026-03-30')
  for(const period of ['all','today','week','month'] as const)assert.equal(inPeriod(null,period,sunday),period==='all')
  for(const value of ['2025-02-29','2026-04-31','2026-1-2','2027-01-03T00:00:00Z',42,{}])assert.ok(!validDay(value))
  assert.deepEqual(restoreDates(2),[null,null])
  assert.deepEqual(restoreDates(2,'2026-04-04'),[null,null])
  assert.deepEqual(restoreDates(3,['2024-02-29','2025-02-29']),['2024-02-29',null,null])
  assert.deepEqual(restoreDates(1,[null,sunday]),[null])
  console.log('Work schedule passed local dates, Monday weeks, month rollover, leap days and legacy saves.')
}
