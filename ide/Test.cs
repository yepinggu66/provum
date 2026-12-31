using System;
using System.IO;
using System.Threading;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Threading;

namespace ProjectX {
partial class Studio {
 void Capture(string path,Window target=null){
  var window=target??win;window.UpdateLayout();
  var root=(FrameworkElement)window.Content;
  var pic=new RenderTargetBitmap((int)root.ActualWidth,(int)root.ActualHeight,96,96,PixelFormats.Pbgra32);
  pic.Render(root);
  var png=new PngBitmapEncoder();png.Frames.Add(BitmapFrame.Create(pic));
  using(var file=new FileStream(path,FileMode.CreateNew))png.Save(file);
 }
 void Await(Func<bool> ready){
  var end=DateTime.Now.AddSeconds(15);
  while(!ready()){
   if(DateTime.Now>end)throw new Exception("Timeout "+UI<TextBox>("Log").Text+" "+UI<TextBlock>("State").Text);
   var f=new DispatcherFrame();
   win.Dispatcher.BeginInvoke(DispatcherPriority.ApplicationIdle,new Action(()=>f.Continue=false));
   Dispatcher.PushFrame(f);
   Thread.Sleep(15);
  }
  win.UpdateLayout();
 }
 void Assert(bool good,string what){if(!good)throw new Exception(what+": "+UI<TextBox>("Log").Text);}
 void Press(string name){var b=UI<Button>(name);Assert(b.IsEnabled,name);b.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));}
 int SelfTest(string dir){
  
  dir=Path.GetFullPath(dir);
  if(Directory.Exists(dir))throw new Exception("Use new test directory");
  Directory.CreateDirectory(dir);
  win.WindowStartupLocation=WindowStartupLocation.Manual;win.Left=-10000;win.Top=-10000;win.ShowInTaskbar=false;win.ShowActivated=false;
  win.Show();Await(()=>current.Box.IsLoaded&&current.Box.LineCount>0);
  var sample=current;
  Open(Path.Combine(root,"deviation.px"));var second=current;Select(sample);
  Await(()=>current.Box.IsLoaded);win.UpdateLayout();
  Toggle(6);Press("Debug");Await(()=>paused||running==null);
  Assert(paused&&current.FocusLine==6&&UI<StackPanel>("Vars").Children.Count==3,"debugger");
  Await(()=>current.Box.IsLoaded);win.UpdateLayout();
  Assert(sample.LineOf(sample.Box.CaretIndex)==5&&sample.LineText(5).Contains("total = total"),"source map");
  Capture(Path.Combine(dir,"debug.png"));
  Press("Next");Await(()=>paused||running==null);Assert(paused&&current.FocusLine==4,"next");
  Press("Out");Await(()=>paused||running==null);Assert(paused&&current.FocusLine==12,"out");
  Toggle(6);Press("Debug");Await(()=>running==null);
  Assert(!failed&&UI<TextBox>("Log").Text.Contains("240"),"continue");
  foreach(var button in new[]{"Run","Interpret","Check"}){
   Press(button);Await(()=>running==null);Assert(!failed&&UI<TextBox>("Log").Text.Contains(button=="Check"?"PXB1":"240"),button);
  }
  Press("Debug");Await(()=>paused||running==null);Assert(paused,"first stop");Press("Stop");Assert(running==null&&!sample.Box.IsReadOnly,"stop");
  var local=Path.Combine(dir,"源码 测试.px");
  File.WriteAllText(local,"let title = 1\nprint(title)\n",utf);Open(local);var doc=current;
  Await(()=>doc.Box.IsLoaded);
  doc.Box.CaretIndex=doc.Box.Text.Length;
  doc.Box.AppendText("pri");doc.Box.CaretIndex=doc.Box.Text.Length;
  Suggest();Assert(popup.IsOpen&&((ListBox)popup.Child).SelectedItem.ToString()=="print","completion");
  popup.IsOpen=false;
  doc.Box.Text=Read(local);
  doc.Box.AppendText("print(42)");
  Assert(doc.Dirty&&Save(doc)&&!doc.Dirty&&Read(local).EndsWith("print(42)"),"save");
  File.WriteAllText(local,"# changed",utf);
  bool conflict=false;try{Save(doc);}catch(IOException){throw;}catch{conflict=true;}
  Assert(conflict&&Read(local)=="# changed","conflict");
  doc.Box.Text="let x = 1\nlet y:Int = true";Press("Check");Await(()=>running==null);
  Assert(failed&&doc.FocusLine==2,"error line");
  QueueCheck();Await(()=>errorLine==2);
  Assert(Candidates("let n: Fl",9,"Fl").Single()=="Float","type completion");
  var s="fn rate(size:Int)->Int {\n return si"; Assert(Candidates(s,s.Length,"si").Contains("size"),"parameter completion");
  doc.Box.Text=second.Box.Text;
  layout=json.Deserialize<Layout>(Read(Path.Combine(root,"deviation.layout.json")));
  Assert(Valid(json.Deserialize<Layout>(json.Serialize(layout))),"layout roundtrip");
  CheckModelAdapter();
  var review=BuildReview();
  review.WindowStartupLocation=WindowStartupLocation.Manual;review.Left=-10000;review.Top=-10000;review.ShowInTaskbar=false;review.ShowActivated=false;review.Show();
  Await(()=>review.IsLoaded);Capture(Path.Combine(dir,"review.png"),review);review.Close();
  MoveBlock(layout,"table","chart");Assert(layout.order[3]=="table","reorder");
  var design=BuildDesigner();
  design.WindowStartupLocation=WindowStartupLocation.Manual;design.Left=-10000;design.Top=-10000;design.ShowInTaskbar=false;design.ShowActivated=false;design.Show();
  Await(()=>canvas.IsLoaded);Capture(Path.Combine(dir,"designer.png"),design);design.Close();
  Start("design");Await(()=>running==null);
  Assert(!failed&&Read(output).Contains("读数偏差检测"),"designer output");
  File.Copy(output,Path.Combine(dir,"demo.html"));
  Start("window");Await(()=>running==null);
  Assert(!failed&&Path.GetExtension(output)==".exe"&&File.Exists(output),"EXE export");
  File.Copy(output,Path.Combine(dir,"demo.exe"));
  var valid=ValidateCandidate(doc.Box.Text,"assert(kernel(110.0) == true)");
  Await(()=>valid.IsCompleted);Assert(!valid.IsFaulted,"AI tests "+valid.Exception);
  var rejected=ValidateCandidate(doc.Box.Text,"assert(kernel(110.0) == false)");
  Await(()=>rejected.IsCompleted);Assert(rejected.IsFaulted,"negative AI test");
  foreach(string target in new[]{"app","wasm","compile","opt","pxc"}){
   Start(target);Await(()=>running==null);Assert(!failed&&File.Exists(output),target);
   if(target=="wasm")Assert(File.ReadAllBytes(output).SequenceEqual(File.ReadAllBytes(Path.Combine(home,"lab","deviation.wasm"))),"wasm");
  }
  doc.Original=doc.Box.Text;
  string project=Path.Combine(dir,"modules");
  Directory.CreateDirectory(Path.Combine(project,"lib"));
  foreach(var folder in new[]{"","lib"})foreach(var p in Directory.GetFiles(Path.Combine(root,"modules",folder)))File.Copy(p,Path.Combine(project,folder,Path.GetFileName(p)));
  Start("pxproject",Path.Combine(project,"project.json"));Await(()=>running==null);
  Assert(!failed&&File.ReadAllBytes(output).SequenceEqual(File.ReadAllBytes(Path.Combine(home,"workshop.pxb"))),"modules");
  Close(doc);
  Open(Path.Combine(root,"meter","main.px"));
  var entry=current;
  Assert(ModuleSymbols("meter").ContainsKey("offset"),"module exports");
  current.Box.CaretIndex=current.Box.Text.IndexOf("offset")+2;
  Definition();Assert(current.Title=="measure.px","F12");
  var measure=current;Toggle(3);current.Conditions[3]="reading > 100";
  watches=new[]{"reading - base"};Select(entry);
  Start("debug-project",Path.Combine(root,"meter","project.json"));Await(()=>paused||running==null);
  Assert(current==measure&&paused&&current.FocusLine==3&&UI<StackPanel>("Vars").Children.Count==3,"project debug");
  Capture(Path.Combine(dir,"project.png"));
  Press("Debug");Await(()=>running==null);
  Assert(!failed&&UI<TextBox>("Log").Text.Contains("107 7")&&!measure.Box.IsReadOnly&&!entry.Box.IsReadOnly,"module resume");
  Console.WriteLine("PASS V1.8 live errors, completion, F12, conditional project debugging, watches, AI checks, designer");
  Select(sample);win.Close();Console.WriteLine("PASS Studio IDE: editor, tabs, file conflict, diagnostics, debug, run, interpret, 8 build targets including EXE");
  return 0;
 }
}
}
