import assert from 'node:assert/strict'
import test from 'node:test'
import starts from '../lib/month-starts-2024-2039.json'
import {lunarCalendarDate,lunarBirthdayCountFilter,parseLunarBirthdayPatch} from '../lib/lunar-birthday'
test('known official Hong Kong month dates including 2027 Chinese New Year',()=>{
 assert.deepEqual(lunarCalendarDate('2027-02-06'),{year:2027,month:1,day:1,leap:false,length:30,hasFollowingLeapMonth:false})
 assert.deepEqual(lunarBirthdayCountFilter('2027-02-06'),{lunarBirthMonth:1,lunarBirthDay:{in:[1]},lunarBirthIsLeap:{in:[false,true]}})
 assert.equal(lunarCalendarDate('2027-02-05')?.month,12)
 assert.equal(lunarCalendarDate('2026-02-17')?.day,1)
 assert.equal(lunarCalendarDate('2026-02-30'),null)
 assert.equal(lunarCalendarDate('2040-01-01'),null)
 assert.equal(lunarCalendarDate('2039-12-16'),null)
})
test('leap month and day 30 rules cannot double count a single lunar birthday',()=>{
 assert.deepEqual(lunarBirthdayCountFilter('2025-06-25'),{lunarBirthMonth:6,lunarBirthDay:{in:[1]},lunarBirthIsLeap:{in:[false]}})
 assert.deepEqual(lunarBirthdayCountFilter('2025-07-25'),{lunarBirthMonth:6,lunarBirthDay:{in:[1]},lunarBirthIsLeap:{in:[true]}})
 assert.deepEqual(lunarBirthdayCountFilter('2025-08-22'),{lunarBirthMonth:6,lunarBirthDay:{in:[29,30]},lunarBirthIsLeap:{in:[true]}})
 assert.deepEqual(lunarBirthdayCountFilter('2026-07-14'),{lunarBirthMonth:6,lunarBirthDay:{in:[1]},lunarBirthIsLeap:{in:[false,true]}})
})
test('all month boundaries have valid 29-30 day lengths and no date gaps',()=>{
 for(let i=0;i<starts.length-1;i++){
  const start=starts[i],next=starts[i+1]
  const date=lunarCalendarDate(start.date)!
  assert.equal(date.year,start.year);assert.equal(date.month,start.month);assert.equal(date.leap,start.leap);assert.equal(date.day,1)
  const end=new Date(Date.parse(next.date+'T00:00:00Z')-86400000).toISOString().slice(0,10)
  assert.equal(lunarCalendarDate(end)?.day,date.length)
 }
})
test('optional lunar patch is independent, complete, strict and supports clearing',()=>{
 assert.equal(parseLunarBirthdayPatch({birthMonth:4,birthDay:27}),undefined)
 assert.deepEqual(parseLunarBirthdayPatch({lunarBirthMonth:1,lunarBirthDay:30,lunarBirthIsLeap:false}),{lunarBirthMonth:1,lunarBirthDay:30,lunarBirthIsLeap:false})
 assert.deepEqual(parseLunarBirthdayPatch({lunarBirthMonth:null,lunarBirthDay:null,lunarBirthIsLeap:null}),{lunarBirthMonth:null,lunarBirthDay:null,lunarBirthIsLeap:null})
 for(const body of [{lunarBirthMonth:1},{lunarBirthMonth:'1',lunarBirthDay:30,lunarBirthIsLeap:false},{lunarBirthMonth:1,lunarBirthDay:31,lunarBirthIsLeap:false},{lunarBirthMonth:1,lunarBirthDay:30,lunarBirthIsLeap:'false'},{lunarBirthMonth:null,lunarBirthDay:1,lunarBirthIsLeap:false}])assert.throws(()=>parseLunarBirthdayPatch(body))
})
