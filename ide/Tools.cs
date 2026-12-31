using System;
using System.Text;
using System.Text.RegularExpressions;
using System.Linq;
using System.IO;
using System.Diagnostics;
using System.Collections.Generic;
using System.Windows;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Controls;
using System.Windows.Threading;
using System.Threading.Tasks;

namespace ProjectX {
partial class Studio {
 string debugRoot;
 readonly HashSet<Doc> sessionDocs=new HashSet<Doc>();
 string[] watches=new string[0];
 bool IsDebug{get{return mode=="debug"||mode=="debug-project";}}
 List<object> DebugPoints(){
  var list=new List<object>();
  foreach(var d in docs){
   string file="";
   if(debugRoot==null){if(d!=running)continue;}
   else{
    var prefix=debugRoot+Path.DirectorySeparatorChar;
    if(d.FileName==null||!d.FileName.StartsWith(prefix,StringComparison.OrdinalIgnoreCase))continue;
    file=d.FileName.Substring(prefix.Length).Replace('\\','/');
   }
   foreach(int n in d.Marks){
    string cond;d.Conditions.TryGetValue(n,out cond);
    list.Add(new{line=n,file=file,condition=cond??""});
   }
  }
  return list;
 }
 void OpenDebugFile(string name){
  string path=Path.GetFullPath(Path.Combine(debugRoot,name));
  if(!path.StartsWith(debugRoot+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase))throw new Exception("调试路径超出工程范围。");
  Open(path);
  if(current.Dirty||current.Original!=Read(path))throw new Exception("调试源文件有未同步的修改，请先保存并检查依赖锁。");
  sessionDocs.Add(current);current.Box.IsReadOnly=true;running=current;
 }
 Window Tool(string title,double width,double height){
  var w=new Window{Title=title,Width=width,Height=height,MinWidth=Math.Min(width,820),MinHeight=Math.Min(height,500),Background=Ink("121925"),Foreground=Ink("DCE5F6"),Owner=win,WindowStartupLocation=WindowStartupLocation.CenterOwner,FontFamily=win.FontFamily,FontSize=13};
  w.Resources=win.Resources;
  return w;
 }
 static TextBox Entry(string text,bool multi=false){
  return new TextBox{Text=text,AcceptsReturn=multi,VerticalScrollBarVisibility=multi?ScrollBarVisibility.Auto:ScrollBarVisibility.Hidden,TextWrapping=TextWrapping.Wrap,Background=Ink("0F1723"),Foreground=Ink("E0EAFA"),BorderBrush=Ink("3E536D"),CaretBrush=Ink("66E3BE"),Padding=new Thickness(9),FontFamily=CodeFont.FontFamily,FontSize=15};
 }
 static TextBlock Caption(string text,string color="AFBED5"){
  return new TextBlock{Text=text,TextWrapping=TextWrapping.Wrap,Foreground=Ink(color),Margin=new Thickness(0,4,0,8),LineHeight=21};
 }
 static Button Btn(string label,Action click,bool primary=false){
  var b=new Button{Content=label,Background=Ink(primary?"62E3BF":"28384F"),Foreground=Ink(primary?"10232D":"E2ECFC"),Padding=new Thickness(12,7,12,7),Margin=new Thickness(0,0,7,0)};
  b.Click+=(s,e)=>click();return b;
 }
 static void DockIt(DockPanel p,UIElement el,Dock dock=Dock.Top){DockPanel.SetDock(el,dock);p.Children.Add(el);}
 string Prompt(string title,string hint,string text,bool multi=false){
  var w=Tool(title,500,multi?325:230);var p=new DockPanel{Margin=new Thickness(18)};w.Content=p;
  DockIt(p,Caption(hint));var box=Entry(text,multi);
  var bar=new StackPanel{Orientation=Orientation.Horizontal,Margin=new Thickness(0,12,0,0)};
  var ok=Btn("确定",()=>w.DialogResult=true,true);ok.IsDefault=!multi;bar.Children.Add(ok);
  var cancel=Btn("取消",()=>w.DialogResult=false);cancel.IsCancel=true;bar.Children.Add(cancel);
  DockIt(p,bar,Dock.Bottom);p.Children.Add(box);box.Focus();
  return w.ShowDialog()==true?box.Text.Trim():null;
 }
 void EditCondition(){
  var d=current;int n=d.LineOf(d.Box.CaretIndex)+1;
  string old;d.Conditions.TryGetValue(n,out old);
  var s=Prompt("条件断点 · "+d.Title+" · "+n,"输入布尔表达式，例如 row == 2 && total > 0。留空改为普通断点。",old??"");
  if(s==null)return;
  d.Marks.Add(n);if(s=="")d.Conditions.Remove(n);else d.Conditions[n]=s;
  Points();d.Redraw();
 }
 void EditWatch(){
  string s=Prompt("监视表达式","每行一个表达式，最多 12 个。在下一次暂停时显示结果。可用 len、abs、sqrt、type、int、float。",String.Join("\r\n",watches),true);
  if(s==null)return;
  var terms=s.Split('\n').Select(x=>x.Trim()).Where(x=>x.Length>0).Distinct().ToArray();
  if(terms.Length>12)throw new Exception("监视上限为 12 项。");
  watches=terms;State("已设置 "+terms.Length+" 个监视表达式，下次暂停时更新");
 }
 // Use a copy for analysis. Never evaluate user code during live diagnostics.
 sealed class Result {public int Status;public string Text,Error;}
 static Task<Result> InvokeTool(string exe,string args,string code){
  return Task.Run(()=>{
   var folder=Path.Combine(Path.GetTempPath(),"pxcheck-"+Guid.NewGuid().ToString("N"));
   Directory.CreateDirectory(folder);
   try{
    File.WriteAllText(Path.Combine(folder,"source.px"),code,utf);
    File.WriteAllText(Path.Combine(folder,"policy.json"),"{\"allow\":[],\"revoke\":[],\"steps\":500000,\"timeoutMs\":4000}",utf);
    using(var p=new Process{StartInfo=new ProcessStartInfo(Path.Combine(home,exe),args){
     UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=folder,StandardErrorEncoding=utf,StandardOutputEncoding=utf,RedirectStandardOutput=true,RedirectStandardError=true}}){
     p.Start();
     var output=p.StandardOutput.ReadToEndAsync();var error=p.StandardError.ReadToEndAsync();
     if(!p.WaitForExit(16000)){p.Kill();p.WaitForExit();throw new Exception("验证超时");}
     return new Result{Status=p.ExitCode,Text=output.Result,Error=error.Result.Trim()};
    }
   }finally{
    foreach(string file in new[]{"source.px","policy.json","out.pxb"})File.Delete(Path.Combine(folder,file));
    Directory.Delete(folder,false);
   }
  });
 }
 readonly DispatcherTimer lint=new DispatcherTimer{Interval=TimeSpan.FromMilliseconds(540)};
 int editVersion,errorLine,errorCol;
 void CancelCheck(){
  lint.Stop();editVersion++;errorLine=0;UI<Button>("Live").Content="";
 }
 void QueueCheck(){
  CancelCheck();if(running==null){UI<Button>("Live").Content="检查中…";lint.Start();}
 }
 async void CheckLive(object sender,EventArgs e){
  lint.Stop();var d=current;var version=editVersion;
  if(d==null||running!=null)return;
  var indicator=UI<Button>("Live");indicator.MaxWidth=410;
  try{
   var project=Manifest(d);
   if(project!=null&&d.Dirty){indicator.Content="模块已修改 · 保存并更新锁后检查";return;}
   var result=await InvokeTool("pxvm.exe",project==null?"check source.px":"project "+Q(project)+" out.pxb",d.Box.Text);
   if(version!=editVersion||d!=current)return;
   indicator.ToolTip=result.Error==""?"F12 跳到定义":result.Error;
   indicator.Foreground=Ink(result.Status==0?"7FE5BD":"FFAAA1");
   if(result.Status==0){indicator.Content=project==null?"✓  静态检查通过":"✓  项目检查通过";return;}
   var m=Regex.Match(result.Error,@"PX (\d+):(\d+)");
   if(project==null&&m.Success){errorLine=int.Parse(m.Groups[1].Value);errorCol=int.Parse(m.Groups[2].Value);}
   indicator.Content=result.Error.Length>43?result.Error.Substring(0,43)+"…":result.Error;
  }catch(Exception ex){if(version==editVersion)indicator.Content=ex.Message;}
 }
 static string Manifest(Doc d){
  if(d.FileName==null)return null;
  var dir=new FileInfo(d.FileName).Directory;
  for(int n=0;n<4&&dir!=null;n++,dir=dir.Parent){
   string path=Path.Combine(dir.FullName,"project.json");
   if(File.Exists(path)&&File.Exists(Path.Combine(dir.FullName,"px.lock.json")))return path;
  }
  return null;
 }
 // Mask comments and strings but keep offsets stable for navigation.
 static string Mask(string s){return Regex.Replace(s,@"#[^\n]*|//[^\n]*|""(?:\\.|[^""\\\n])*""?",m=>new string(' ',m.Length));}
 static readonly Regex Id=new Regex(@"[\p{L}\p{M}_\d]+");
 static IEnumerable<string> VisibleSymbols(string source){
  var stack=new Stack<HashSet<string>>();stack.Push(new HashSet<string>());
  string[] args=null;
  foreach(Match token in Regex.Matches(source,@"\bfn\s+\w+\s*\(([^)]*)\)|\b(?:let|for|discover)\s+(\w+)|[{}]")){
   if(token.Groups[1].Success){args=token.Groups[1].Value.Split(',').Select(x=>x.Split(':')[0].Trim()).ToArray();}
   else if(token.Groups[2].Success)stack.Peek().Add(token.Groups[2].Value);
   else if(token.Value=="{"){stack.Push(new HashSet<string>(args??new string[0]));args=null;}
   else if(stack.Count>1)stack.Pop();
  }
  return stack.SelectMany(s=>s).Where(x=>x.Length>0);
 }
 string[] Candidates(string src,int end,string prefix){
  string masked=Mask(src),left=masked.Substring(0,end-prefix.Length);
  IEnumerable<string> options;
  var dot=Regex.Match(left,@"(\w+)\.$");
  if(dot.Success){
   options=ModuleSymbols(dot.Groups[1].Value).Keys;
  }else if(Regex.IsMatch(left,@"\b\w+\s*:\s*$|->\s*$"))options=types.Split(' ');
  else options=VisibleSymbols(left).Concat(Regex.Matches(masked,@"\bfn\s+(\w+)").Cast<Match>().Select(m=>m.Groups[1].Value)).Concat(Words);
  return options.Where(x=>x.StartsWith(prefix,StringComparison.Ordinal)&&x!=prefix).Distinct().Take(24).ToArray();
 }
 Dictionary<string,string> ModuleSymbols(string alias){
  var map=new Dictionary<string,string>();string path=Manifest(current);if(path==null)return map;
  try{
   string folder=Path.GetDirectoryName(path)+Path.DirectorySeparatorChar;
   dynamic manifest=json.DeserializeObject(Read(path));
   foreach(var pair in (Dictionary<string,object>)manifest["modules"]){
    dynamic unit=pair.Value;
    if(!String.Equals(Path.GetFullPath(folder+(string)unit["file"]),current.FileName,StringComparison.OrdinalIgnoreCase))continue;
    dynamic target=manifest["modules"][unit["imports"][alias]["module"]];
    string file=Path.GetFullPath(folder+(string)target["file"]);
    if(!file.StartsWith(folder,StringComparison.OrdinalIgnoreCase)||!file.EndsWith(".px",StringComparison.OrdinalIgnoreCase))return map;
    foreach(string name in target["exports"])map[name]=file;
   }
  }catch(Exception){map.Clear();}
  return map;
 }
 void Definition(){
  string text=Mask(current.Box.Text);int pos=current.Box.CaretIndex;
  var word=Id.Matches(text).Cast<Match>().FirstOrDefault(m=>m.Index<=pos&&pos<=m.Index+m.Length);
  if(word==null){State("请把光标放在函数名称上");return;}
  var dot=Regex.Match(text.Substring(0,word.Index),@"(\w+)\.$");
  if(dot.Success){
   string file;if(!ModuleSymbols(dot.Groups[1].Value).TryGetValue(word.Value,out file)){State("未找到导出函数");return;}
   Open(file);text=Mask(current.Box.Text);
  }
  var def=Regex.Match(text,@"\bfn\s+("+Regex.Escape(word.Value)+@")\s*\(");
  if(!def.Success){State("没有找到函数定义");return;}
  int index=def.Groups[1].Index;current.Jump(current.LineOf(index)+1);
  current.Box.Select(index,word.Length);State("已定位 "+word.Value);
 }
 void InitTools(){
  lint.Tick+=CheckLive;
  Click("Live",()=>{if(errorLine>0)current.Jump(errorLine,errorCol);else QueueCheck();});
  Click("Condition",EditCondition);Click("Watch",EditWatch);
  Click("ProjectDebug",()=>Start("debug-project"));Click("Design",Designer);Click("Review",Review);
 }
}
}
