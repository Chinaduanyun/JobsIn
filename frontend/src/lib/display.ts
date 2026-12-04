export function facts(...values:(string|null|undefined)[]):string {
 return values.map(v=>v?.trim()).filter(Boolean).join(' / ')
}
export function displayTime(value:string):string {
 if(!value)return ''
 // Legacy server timestamps are Shanghai wall time without offset.
 const match=value.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/)
 if(match)return `${match[1]}年${match[2]}月${match[3]}日 ${match[4]}:${match[5]}`
 return value
}
